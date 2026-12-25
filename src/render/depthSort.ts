/**
 * Nasdaqia Tactics Online v1.20.0 — Unified 360° Camera-Space Depth Sorting & Yaw Math
 *
 * Camera orbits around `target` at offset:
 *   (+sin(yaw) * horiz, +vert, +cos(yaw) * horiz)
 * Therefore, projecting world `(x, z)` onto the horizontal camera-to-origin axis
 * gives larger values for points closer to the camera (drawn later in painter's order).
 */

export const ENTITY_RENDER_ORDER_BASE = 300;
export const BADGE_RENDER_ORDER_BASE = 750;
export const RENDER_ORDER_DEPTH_SCALE = 10;

export function computeCameraSpaceDepth(
  worldX: number,
  worldZ: number,
  cameraYaw: number
): number {
  return worldX * Math.sin(cameraYaw) + worldZ * Math.cos(cameraYaw);
}

export function computeEntityRenderOrder(
  worldX: number,
  worldZ: number,
  cameraYaw: number,
  layerOffset = 0
): number {
  return (
    ENTITY_RENDER_ORDER_BASE +
    Math.round(computeCameraSpaceDepth(worldX, worldZ, cameraYaw) * RENDER_ORDER_DEPTH_SCALE) +
    layerOffset
  );
}

export function computeBadgeRenderOrder(
  worldX: number,
  worldZ: number,
  cameraYaw: number,
  layerOffset = 0
): number {
  return (
    BADGE_RENDER_ORDER_BASE +
    Math.round(computeCameraSpaceDepth(worldX, worldZ, cameraYaw) * RENDER_ORDER_DEPTH_SCALE) +
    layerOffset
  );
}

export function normalizeYawDegrees(yawRadians: number): number {
  const deg = (yawRadians * 180) / Math.PI;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped >= 360 ? 0 : wrapped;
}

export function shortestAngularDelta(fromRad: number, toRad: number): number {
  return Math.atan2(Math.sin(toRad - fromRad), Math.cos(toRad - fromRad));
}

export function getCompassCardinalLabel(yawDegrees: number): string {
  const norm = ((yawDegrees % 360) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
  const idx = Math.round(norm / 45) % 8;
  return dirs[idx];
}
