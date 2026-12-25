import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parseMapGrid } from '../../src/core/dataLoader';
import { highGroundKey } from '../../src/core/highGround';
import type { GameState, HighGroundDamageState, MapDef } from '../../src/core/types';
import { CameraController } from '../../src/render/CameraController';
import {
  computeCameraSpaceDepth,
  computeEntityRenderOrder,
  getCompassCardinalLabel,
  normalizeYawDegrees,
  shortestAngularDelta,
} from '../../src/render/depthSort';
import {
  computeReachablePerimeterEdges,
  FACTION_HIGHLIGHT_COLORS,
  resolveMovementHighlightColor,
} from '../../src/render/movementHighlight';
import { HIGH_GROUND_HEIGHT, TerrainBuilder, TILE_SIZE, tileToWorld } from '../../src/render/TerrainBuilder';
import { CAMERA_PRESETS, type MapThemeEntry } from '../../src/render/types';

function makeMockDomElement() {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  return {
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    dispatch(type: string, ev: unknown) {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    },
  } as unknown as HTMLElement & { dispatch: (type: string, ev: unknown) => void };
}

function makeMockCanvasDocument() {
  return {
    createElement: () => ({
      width: 256,
      height: 256,
      getContext: () => ({
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        globalAlpha: 1,
        fillRect: () => {},
        clearRect: () => {},
        strokeRect: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        arc: () => {},
        ellipse: () => {},
        fill: () => {},
        stroke: () => {},
        clip: () => {},
        save: () => {},
        restore: () => {},
        rect: () => {},
        fillText: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
      }),
    }),
  };
}

describe('Nasdaqia Tactics Online v1.20.0 — Highlights, 360° Camera & Stationary High Ground', () => {
  describe('Part A — Continuous Faction-Outlined Movement Perimeter', () => {
    it('extracts exact outer edges and zero interior edges for a 1x1 tile', () => {
      const geom = computeReachablePerimeterEdges([{ x: 3, y: 4 }]);
      expect(geom.outerEdges).toHaveLength(4);
      expect(geom.interiorEdges).toHaveLength(0);
      expect(geom.loops).toHaveLength(1);
      expect(geom.loops[0]).toHaveLength(4);
      expect(geom.minX).toBe(3);
      expect(geom.maxX).toBe(3);
      expect(geom.minY).toBe(4);
      expect(geom.maxY).toBe(4);
    });

    it('deduplicates shared interior edges on a 2x2 reachable square', () => {
      const geom = computeReachablePerimeterEdges([
        { x: 1, y: 1 },
        { x: 2, y: 1 },
        { x: 1, y: 2 },
        { x: 2, y: 2 },
      ]);
      expect(geom.outerEdges).toHaveLength(8);
      expect(geom.interiorEdges).toHaveLength(4);
      expect(geom.loops).toHaveLength(1);
      expect(geom.loops[0]).toHaveLength(8);
    });

    it('outlines both outer boundary and inner cutout holes around impassable tiles', () => {
      const ring = [
        { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
        { x: 0, y: 1 },                 { x: 2, y: 1 },
        { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
      ];
      const geom = computeReachablePerimeterEdges(ring);
      // 12 outer boundary segments + 4 inner hole segments around (1,1)
      expect(geom.outerEdges).toHaveLength(16);
      expect(geom.loops).toHaveLength(2);
      const lengths = geom.loops.map((l) => l.length).sort((a, b) => a - b);
      expect(lengths).toEqual([4, 12]);
    });

    it('handles disjoint reachable islands as separate closed loops', () => {
      const geom = computeReachablePerimeterEdges([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ]);
      expect(geom.outerEdges).toHaveLength(8);
      expect(geom.interiorEdges).toHaveLength(0);
      expect(geom.loops).toHaveLength(2);
    });

    it('maps all 5 factions to distinct canonical colors matching tokens.css', () => {
      const vals = Object.values(FACTION_HIGHLIGHT_COLORS);
      expect(vals).toHaveLength(5);
      expect(new Set(vals).size).toBe(5);
      expect(resolveMovementHighlightColor('nivi', 'p1')).toBe('#76b900');
      expect(resolveMovementHighlightColor('alpha', 'p1')).toBe('#fbbc05');
      expect(resolveMovementHighlightColor('micro', 'p1')).toBe('#4aa3ff');
      expect(resolveMovementHighlightColor('metty', 'p1')).toBe('#2563eb');
      expect(resolveMovementHighlightColor('appla', 'p1')).toBe('#67e8f9');
      expect(resolveMovementHighlightColor(null, 'p2')).toBe('#fb7185');
    });
  });

  describe('Part B — 360° Free-Rotating Camera & Dynamic Camera-Space Depth Sort', () => {
    it('computes shortest angular deltas without wrapping 350° backward', () => {
      const d1 = shortestAngularDelta((350 * Math.PI) / 180, 0);
      expect((d1 * 180) / Math.PI).toBeCloseTo(10, 4);
      const d2 = shortestAngularDelta((10 * Math.PI) / 180, 0);
      expect((d2 * 180) / Math.PI).toBeCloseTo(-10, 4);
      expect(normalizeYawDegrees(-Math.PI / 2)).toBeCloseTo(270, 4);
      expect(getCompassCardinalLabel(0)).toBe('N');
      expect(getCompassCardinalLabel(90)).toBe('E');
      expect(getCompassCardinalLabel(180)).toBe('S');
      expect(getCompassCardinalLabel(270)).toBe('W');
    });

    it('defaults orbit_2_5d yaw to 0°, allows 360° spin + shortest reset, and locks top_down yaw', () => {
      expect(CAMERA_PRESETS.orbit_2_5d.yaw).toBe(0);
      const dom = makeMockDomElement();
      const origWin = (globalThis as { window?: unknown }).window;
      (globalThis as { window?: unknown }).window = {
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      try {
        const ctrl = new CameraController(dom, {
          onTap: () => {},
          onPointerMove: () => {},
          onPointerLeave: () => {},
        });
        ctrl.setPreset('orbit_2_5d', true);
        expect(ctrl.getYawDegrees()).toBeCloseTo(0, 4);
        expect(ctrl.isYawRotationAllowed()).toBe(true);

        // Rotate via key input
        ctrl.setKeyRotateDir(1);
        for (let i = 0; i < 10; i++) ctrl.update(0.05);
        ctrl.setKeyRotateDir(0);
        expect(ctrl.getYawDegrees()).toBeGreaterThan(25);

        // Reset via shortest arc from 350° back to 0°
        ctrl.setYawDegrees(350, true);
        expect(ctrl.getYawDegrees()).toBeCloseTo(350, 2);
        ctrl.resetYaw(0);
        for (let i = 0; i < 40; i++) ctrl.update(0.05);
        const finalYaw = ctrl.getYawDegrees();
        expect(finalYaw < 1 || finalYaw > 359).toBe(true);

        // Switch to top_down -> yaw locked to 0° and ignores orbit/key rotate
        ctrl.setPreset('top_down', true);
        expect(ctrl.isYawRotationAllowed()).toBe(false);
        expect(ctrl.getYawDegrees()).toBeCloseTo(0, 4);
        ctrl.setKeyRotateDir(1);
        ctrl.setYawDegrees(135, true);
        ctrl.update(0.1);
        expect(ctrl.getYawDegrees()).toBeCloseTo(0, 4);

        ctrl.dispose();
      } finally {
        (globalThis as { window?: unknown }).window = origWin;
      }
    });

    it('dynamically swaps unit-vs-building renderOrder at 0°, 90°, 180°, and 270°', () => {
      const bX = 0;
      const bZ = 0;
      const northUnit = { x: 0, z: -1 };
      const eastUnit = { x: 1, z: 0 };

      // 0° (camera at +Z looking North): North unit is BEHIND building
      expect(computeEntityRenderOrder(northUnit.x, northUnit.z, 0, 2)).toBeLessThan(
        computeEntityRenderOrder(bX, bZ, 0, 0)
      );
      // 180° (camera at -Z looking South): North unit is IN FRONT of building
      expect(computeEntityRenderOrder(northUnit.x, northUnit.z, Math.PI, 2)).toBeGreaterThan(
        computeEntityRenderOrder(bX, bZ, Math.PI, 0)
      );
      // 90° (camera at +X looking West): East unit is IN FRONT of building
      expect(computeEntityRenderOrder(eastUnit.x, eastUnit.z, Math.PI / 2, 2)).toBeGreaterThan(
        computeEntityRenderOrder(bX, bZ, Math.PI / 2, 0)
      );
      // 270° (camera at -X looking East): East unit is BEHIND building
      expect(computeEntityRenderOrder(eastUnit.x, eastUnit.z, (3 * Math.PI) / 2, 2)).toBeLessThan(
        computeEntityRenderOrder(bX, bZ, (3 * Math.PI) / 2, 0)
      );

      // Unit standing ON top of High-Ground tile ALWAYS draws after its building at all 4 angles
      for (const deg of [0, 90, 180, 270]) {
        const yaw = (deg * Math.PI) / 180;
        expect(computeCameraSpaceDepth(bX, bZ, yaw)).toBeCloseTo(0, 6);
        expect(computeEntityRenderOrder(bX, bZ, yaw, 3)).toBeGreaterThan(
          computeEntityRenderOrder(bX, bZ, yaw, 0)
        );
      }
    });
  });

  describe('Part C — Stationary Board-Anchored 3D High-Ground Footprint Lock', () => {
    it('keeps active High-Ground buildings strictly un-rotated and inside tile footprint at 0°/90°/180°/270°', async () => {
      const rootDir = process.cwd();
      const origDoc = (globalThis as { document?: unknown }).document;
      const origLoad = THREE.TextureLoader.prototype.load;
      (globalThis as { document?: unknown }).document = makeMockCanvasDocument();
      const spy = vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(() => {
        const tex = new THREE.Texture();
        tex.needsUpdate = true;
        return tex;
      });

      try {
        for (const mapId of ['large_north_pole', 'medium_cloud_campus']) {
          const rawMap = JSON.parse(
            fs.readFileSync(path.resolve(rootDir, `public/data/maps/${mapId}.json`), 'utf8')
          ) as MapDef;
          const themes = JSON.parse(
            fs.readFileSync(path.resolve(rootDir, 'public/data/map_themes.json'), 'utf8')
          ) as { maps: Record<string, MapThemeEntry> };
          const parsed = parseMapGrid(rawMap);
          const hgCoords: Array<{ x: number; y: number }> = [];
          for (let y = 0; y < parsed.def.rows; y++) {
            for (let x = 0; x < parsed.def.cols; x++) {
              if (parsed.tiles[y]?.[x]?.type === 'high_ground') {
                hgCoords.push({ x, y });
              }
            }
          }
          expect(hgCoords.length).toBeGreaterThan(0);

          const { getHighGroundThemeForMap } = await import('../../src/core/highGround');
          const hgTheme = getHighGroundThemeForMap(mapId);
          const highGroundStructures: Record<
            string,
            {
              x: number;
              y: number;
              structureHp: number;
              maxStructureHp: number;
              damageState: HighGroundDamageState;
              theme: ReturnType<typeof getHighGroundThemeForMap>;
            }
          > = {};
          hgCoords.forEach((pos, idx) => {
            const k = highGroundKey(pos.x, pos.y);
            highGroundStructures[k] = {
              x: pos.x,
              y: pos.y,
              structureHp: idx === 0 ? 0 : idx === 1 ? 1 : 2,
              maxStructureHp: 2,
              damageState: idx === 0 ? 'collapsed' : idx === 1 ? 'cracked' : 'intact',
              theme: hgTheme,
            };
          });

          const builder = new TerrainBuilder(1);
          builder.rebuildIfNeeded({
            map: parsed,
            mapTheme: themes.maps[mapId],
            gameState: {
              mapId,
              cols: parsed.def.cols,
              rows: parsed.def.rows,
              rules: { enableV11Terrain: true, enableVixHazards: false },
              units: {},
              players: { p1: { faction: 'Nivi' }, p2: { faction: 'Micro' } },
              exchangePoints: [],
              highGroundStructures,
            } as unknown as GameState,
            isNight: false,
            enableV11Terrain: true,
            vixRegime: 'normal',
            showCoords: false,
            showFlankDividers: true,
          });

          const priv = builder as unknown as {
            highGroundVisuals: Array<{
              gridX: number;
              gridY: number;
              worldX: number;
              worldZ: number;
              damageState: HighGroundDamageState;
              buildingGroup?: THREE.Group;
              rubbleMesh?: THREE.Mesh;
            }>;
          };

          for (const deg of [0, 90, 180, 270]) {
            const yaw = (deg * Math.PI) / 180;
            builder.update(0, yaw, 0.56);
            for (const hg of priv.highGroundVisuals) {
              const expected = tileToWorld(hg.gridX, hg.gridY, parsed.def.cols, parsed.def.rows);
              expect(hg.worldX).toBeCloseTo(expected.wx, 5);
              expect(hg.worldZ).toBeCloseTo(expected.wz, 5);
              if (hg.damageState === 'collapsed') {
                expect(hg.rubbleMesh?.visible).toBe(true);
                expect(hg.rubbleMesh?.position.y).toBeLessThanOrEqual(0.02);
              } else {
                const grp = hg.buildingGroup!;
                expect(grp).toBeDefined();
                expect(grp.visible).toBe(true);
                expect(grp.rotation.x).toBe(0);
                expect(grp.rotation.y).toBe(0);
                expect(grp.rotation.z).toBe(0);
                // Check bounding box strictly inside single 1x1 tile footprint & capped at HIGH_GROUND_HEIGHT
                const box = new THREE.Box3().setFromObject(grp);
                expect(box.max.x - box.min.x).toBeLessThanOrEqual(TILE_SIZE + 1e-4);
                expect(box.max.z - box.min.z).toBeLessThanOrEqual(TILE_SIZE + 1e-4);
                expect(box.max.y).toBeLessThanOrEqual(HIGH_GROUND_HEIGHT + 0.02);
                expect(box.min.y).toBeGreaterThanOrEqual(-0.02);
              }
            }
          }
          expect(builder.getHighGroundPickMeshes().length).toBe(
            hgCoords.length - 1 // collapsed rubble excluded from 3D building pick list
          );
          builder.dispose();
        }
      } finally {
        spy.mockRestore();
        THREE.TextureLoader.prototype.load = origLoad;
        (globalThis as { document?: unknown }).document = origDoc;
      }
    });
  });
});
