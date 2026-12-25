import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  buildNeutralMarketState,
  createInitialState,
  loadCanonicalData,
  parseMapGrid,
} from '../../src/core';
import type { MapDef } from '../../src/core/types';
import {
  PROCEDURAL_PROP_3D_IDS,
  ProceduralPropFactory,
} from '../../src/render/ProceduralProps3D';
import { TerrainBuilder } from '../../src/render/TerrainBuilder';

const publicDir = path.resolve(process.cwd(), 'public');
const mapsDir = path.join(publicDir, 'data', 'maps');

function withMockedCanvasAndTextures<T>(fn: () => T | Promise<T>): T | Promise<T> {
  const origDocument = (globalThis as { document?: unknown }).document;
  const origLoad = THREE.TextureLoader.prototype.load;
  const loadSpy = vi
    .spyOn(THREE.TextureLoader.prototype, 'load')
    .mockImplementation((url: string) => {
      const tex = new THREE.Texture();
      tex.name = url;
      return tex;
    });
  const fakeGrad = { addColorStop: vi.fn() };
  const fakeCtx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    createRadialGradient: vi.fn(() => fakeGrad),
    createLinearGradient: vi.fn(() => fakeGrad),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
  };
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 256, height: 256, getContext: () => fakeCtx }),
  };

  const cleanup = () => {
    loadSpy.mockRestore();
    THREE.TextureLoader.prototype.load = origLoad;
    (globalThis as { document?: unknown }).document = origDocument;
  };

  try {
    const res = fn();
    if (res && typeof (res as Promise<T>).finally === 'function') {
      return (res as Promise<T>).finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

describe('v1.20.1 Board-Stationary 3D Props & Flush Grounding', () => {
  it('builds every PROCEDURAL_PROP_3D_IDS model flush at y >= 0 and strictly inside a 1x1 tile footprint', () => {
    withMockedCanvasAndTextures(() => {
      const factory = new ProceduralPropFactory();
      try {
        expect(PROCEDURAL_PROP_3D_IDS.size).toBeGreaterThanOrEqual(50);
        for (const isNight of [false, true]) {
          for (const assetId of PROCEDURAL_PROP_3D_IDS) {
            const grp = factory.build(assetId, isNight);
            expect(grp, `Failed to build ${assetId} (${isNight ? 'night' : 'day'})`).not.toBeNull();
            grp!.updateMatrixWorld(true);
            const box = new THREE.Box3();
            const tmpV = new THREE.Vector3();
            grp!.traverse((obj) => {
              if (obj instanceof THREE.Mesh && obj.geometry) {
                const pos = obj.geometry.getAttribute('position');
                if (pos) {
                  for (let i = 0; i < pos.count; i++) {
                    tmpV.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
                    box.expandByPoint(tmpV);
                  }
                }
              }
            });
            expect(box.isEmpty(), `Empty bounding box for ${assetId}`).toBe(false);
            expect(
              box.min.y,
              `${assetId} sinks below ground (min.y=${box.min.y.toFixed(4)})`
            ).toBeGreaterThanOrEqual(-0.002);
            const maxHalfSpan = Math.max(
              Math.abs(box.min.x),
              Math.abs(box.max.x),
              Math.abs(box.min.z),
              Math.abs(box.max.z)
            );
            expect(
              maxHalfSpan,
              `${assetId} overhangs 1x1 tile (maxHalfSpan=${maxHalfSpan.toFixed(4)})`
            ).toBeLessThanOrEqual(0.49);
          }
        }
      } finally {
        factory.dispose();
      }
    });
  });

  it('locks all master_v3 & holiday_v1_1 board props stationary at y=0 with dynamic renderOrder reversal', async () => {
    const data = await loadCanonicalData();
    const mapThemes = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
    ) as { maps: Record<string, import('../../src/render/types').MapThemeEntry> };

    await withMockedCanvasAndTextures(async () => {
      const mapIds = [
        'medium_cloud_campus',
        'small_christmas_village',
        'medium_polar_express_depot',
        'medium_antitrust_canyon',
        'large_wall_street_corridor',
      ] as const;

      for (const mapId of mapIds) {
        const mapDef = JSON.parse(
          fs.readFileSync(path.join(mapsDir, `${mapId}.json`), 'utf-8')
        ) as MapDef;
        const parsed = parseMapGrid(mapDef);
        const state = createInitialState({
          data,
          mapDef,
          matchSeed: 1201,
          marketState: buildNeutralMarketState(),
          rules: { tier: mapDef.tier, mapId, enableV11Terrain: true },
        });

        const builder = new TerrainBuilder(4);
        builder.rebuildIfNeeded({
          map: parsed,
          mapTheme: mapThemes.maps[mapId],
          gameState: state,
          isNight: false,
          enableV11Terrain: true,
          vixRegime: 'normal',
          showCoords: false,
          showFlankDividers: true,
        });

        const ordersAt0 = new Map<string, number>();
        for (const deg of [0, 90, 180, 270]) {
          builder.update(0, (deg * Math.PI) / 180, 0.56);
          const tele = builder.getPropGroundTelemetry();
          expect(tele.stationaryProps.length, `${mapId} should have stationary 3D props`).toBeGreaterThan(10);
          for (const p of tele.stationaryProps) {
            expect(p.posY, `${mapId} ${p.assetId} floating at (${p.x},${p.y})`).toBe(0);
            expect(p.rotX, `${mapId} ${p.assetId} tilted at ${deg}deg`).toBe(0);
            expect(p.rotY, `${mapId} ${p.assetId} rotated at ${deg}deg`).toBe(0);
            expect(p.rotZ, `${mapId} ${p.assetId} rolled at ${deg}deg`).toBe(0);
            expect(p.visible, `${mapId} ${p.assetId} hidden in 2.5D mode`).toBe(true);
            expect(p.hasShadow, `${mapId} ${p.assetId} missing contact shadow`).toBe(true);
            if (deg === 0) {
              ordersAt0.set(`${p.x},${p.y}`, p.renderOrder);
            }
          }

          if (deg === 180) {
            // Confirm Northmost vs Southmost prop strictly reverses renderOrder between 0° and 180°
            const sortedByZ = [...tele.stationaryProps].sort((a, b) => a.worldZ - b.worldZ);
            const north = sortedByZ[0];
            const south = sortedByZ[sortedByZ.length - 1];
            const n0 = ordersAt0.get(`${north.x},${north.y}`)!;
            const s0 = ordersAt0.get(`${south.x},${south.y}`)!;
            expect(s0, `${mapId} south should draw after north at 0°`).toBeGreaterThan(n0);
            expect(
              north.renderOrder,
              `${mapId} north should draw after south at 180°`
            ).toBeGreaterThan(south.renderOrder);
          }
        }

        // Top-Down mode hides 3D props cleanly (switching to flat topdown WebP overlays)
        builder.update(0, 0, 0.06);
        const tdTele = builder.getPropGroundTelemetry();
        expect(tdTele.stationaryProps.every((p) => !p.visible)).toBe(true);

        if (mapId === 'medium_cloud_campus') {
          expect(tdTele.stationaryProps.length).toBe(66);
        }

        builder.dispose();
      }
    });
  });

  it('grounds North Pole pine and gift billboards flush at y = 0.0 with contact shadows', async () => {
    const data = await loadCanonicalData();
    const mapThemes = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'data', 'map_themes.json'), 'utf-8')
    ) as { maps: Record<string, import('../../src/render/types').MapThemeEntry> };

    await withMockedCanvasAndTextures(async () => {
      const mapDef = JSON.parse(
        fs.readFileSync(path.join(mapsDir, 'large_north_pole.json'), 'utf-8')
      ) as MapDef;
      const parsed = parseMapGrid(mapDef);
      const state = createInitialState({
        data,
        mapDef,
        matchSeed: 1225,
        marketState: buildNeutralMarketState(),
        rules: { tier: mapDef.tier, mapId: 'large_north_pole', enableV11Terrain: true },
      });

      const builder = new TerrainBuilder(4);
      builder.rebuildIfNeeded({
        map: parsed,
        mapTheme: mapThemes.maps.large_north_pole,
        gameState: state,
        isNight: false,
        enableV11Terrain: true,
        vixRegime: 'normal',
        showCoords: false,
        showFlankDividers: true,
      });
      builder.update(0, 0, 0.56);
      const tele = builder.getPropGroundTelemetry();
      expect(tele.billboardProps.length).toBeGreaterThan(20);
      for (const b of tele.billboardProps) {
        expect(b.posY).toBe(0);
        expect(b.hasShadow).toBe(true);
        expect(b.visible).toBe(true);
      }
      builder.dispose();
    });
  });
});
