/**
 * Nasdaqia Tactics Online v1.20.0 — Continuous Faction-Outlined Movement Highlights
 *
 * Computes exact orthogonal boundary edges around any reachable tile set (including
 * inner cutouts around walls, rivers, high-ground buildings, or impassable tiles)
 * and renders a high-contrast 3-layer rounded perimeter stroke shared by both the
 * Three.js WebGL board overlay and the 2D canvas fallback.
 */

import type { FactionKey, GridPos } from '../core/types';

export const FACTION_HIGHLIGHT_COLORS: Readonly<Record<FactionKey, string>> = {
  appla: '#67e8f9', // --fac-accent (frosted ice cyan)
  micro: '#4aa3ff', // --fac-primary (azure blue)
  alpha: '#fbbc05', // --fac-accent (chrome gold)
  metty: '#2563eb', // --fac-primary (horizon royal blue)
  nivi: '#76b900', // --fac-primary (emerald green)
};

export function resolveMovementHighlightColor(
  faction?: FactionKey | null,
  owner?: 'p1' | 'p2' | null
): string {
  if (faction && faction in FACTION_HIGHLIGHT_COLORS) {
    return FACTION_HIGHLIGHT_COLORS[faction];
  }
  return owner === 'p2' ? '#fb7185' : '#38bdf8';
}

export interface PerimeterEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  side: 'N' | 'S' | 'E' | 'W';
}

export interface VertexPoint {
  x: number;
  y: number;
}

export interface ReachablePerimeterGeometry {
  outerEdges: PerimeterEdge[];
  interiorEdges: PerimeterEdge[];
  loops: VertexPoint[][];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function vertexKey(x: number, y: number): string {
  return `${x},${y}`;
}

/**
 * Right-turn preference at ambiguous figure-8 vertices so outer loops stay tight
 * and non-self-crossing while visiting every directed outer edge exactly once.
 */
function pickNextEdge(
  current: PerimeterEdge,
  candidates: number[],
  edges: readonly PerimeterEdge[],
  used: Uint8Array
): number {
  const dx = current.x2 - current.x1;
  const dy = current.y2 - current.y1;

  // Direction score in screen coords (+x right, +y down) for clockwise-interior winding:
  // Right turn (cross > 0? Wait: with y down, right turn of (1,0) is (0,1), dot=(0), cross=1)
  // Prefer: right turn (3), straight (2), left turn (1), U-turn (0)
  let bestIdx = -1;
  let bestScore = -1;
  for (const edgeIdx of candidates) {
    if (used[edgeIdx]) continue;
    const cand = edges[edgeIdx];
    const ndx = cand.x2 - cand.x1;
    const ndy = cand.y2 - cand.y1;
    const dot = dx * ndx + dy * ndy;
    const cross = dx * ndy - dy * ndx;
    let score = 0;
    if (cross > 0) score = 3;
    else if (dot > 0) score = 2;
    else if (cross < 0) score = 1;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = edgeIdx;
    }
  }
  return bestIdx;
}

function stitchOuterLoops(outerEdges: readonly PerimeterEdge[]): VertexPoint[][] {
  if (outerEdges.length === 0) return [];
  const outgoing = new Map<string, number[]>();
  for (let i = 0; i < outerEdges.length; i++) {
    const e = outerEdges[i];
    const k = vertexKey(e.x1, e.y1);
    let arr = outgoing.get(k);
    if (!arr) {
      arr = [];
      outgoing.set(k, arr);
    }
    arr.push(i);
  }

  const used = new Uint8Array(outerEdges.length);
  const loops: VertexPoint[][] = [];

  for (let startIdx = 0; startIdx < outerEdges.length; startIdx++) {
    if (used[startIdx]) continue;
    const loop: VertexPoint[] = [];
    let currentIdx = startIdx;
    const startX = outerEdges[startIdx].x1;
    const startY = outerEdges[startIdx].y1;
    loop.push({ x: startX, y: startY });

    let guard = outerEdges.length + 2;
    while (guard-- > 0) {
      used[currentIdx] = 1;
      const edge = outerEdges[currentIdx];
      if (edge.x2 === startX && edge.y2 === startY) {
        break;
      }
      loop.push({ x: edge.x2, y: edge.y2 });
      const candidates = outgoing.get(vertexKey(edge.x2, edge.y2));
      if (!candidates) break;
      const nextIdx = pickNextEdge(edge, candidates, outerEdges, used);
      if (nextIdx === -1) break;
      currentIdx = nextIdx;
    }

    if (loop.length >= 3) {
      loops.push(loop);
    }
  }

  return loops;
}

export function computeReachablePerimeterEdges(
  tiles: readonly GridPos[]
): ReachablePerimeterGeometry {
  if (tiles.length === 0) {
    return {
      outerEdges: [],
      interiorEdges: [],
      loops: [],
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
    };
  }

  const tileSet = new Set<string>();
  const uniqueTiles: GridPos[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const t of tiles) {
    const k = `${t.x},${t.y}`;
    if (tileSet.has(k)) continue;
    tileSet.add(k);
    uniqueTiles.push({ x: t.x, y: t.y });
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x > maxX) maxX = t.x;
    if (t.y > maxY) maxY = t.y;
  }

  const outerEdges: PerimeterEdge[] = [];
  const interiorEdges: PerimeterEdge[] = [];

  for (const t of uniqueTiles) {
    const { x, y } = t;
    // N neighbor: clockwise outer edge (x,y) -> (x+1,y)
    if (!tileSet.has(`${x},${y - 1}`)) {
      outerEdges.push({ x1: x, y1: y, x2: x + 1, y2: y, side: 'N' });
    }
    // E neighbor: outer edge (x+1,y) -> (x+1,y+1), or emit shared interior edge once
    if (!tileSet.has(`${x + 1},${y}`)) {
      outerEdges.push({ x1: x + 1, y1: y, x2: x + 1, y2: y + 1, side: 'E' });
    } else {
      interiorEdges.push({ x1: x + 1, y1: y, x2: x + 1, y2: y + 1, side: 'E' });
    }
    // S neighbor: outer edge (x+1,y+1) -> (x,y+1), or emit shared interior edge once
    if (!tileSet.has(`${x},${y + 1}`)) {
      outerEdges.push({ x1: x + 1, y1: y + 1, x2: x, y2: y + 1, side: 'S' });
    } else {
      interiorEdges.push({ x1: x, y1: y + 1, x2: x + 1, y2: y + 1, side: 'S' });
    }
    // W neighbor: outer edge (x,y+1) -> (x,y)
    if (!tileSet.has(`${x - 1},${y}`)) {
      outerEdges.push({ x1: x, y1: y + 1, x2: x, y2: y, side: 'W' });
    }
  }

  const loops = stitchOuterLoops(outerEdges);
  return {
    outerEdges,
    interiorEdges,
    loops,
    minX,
    minY,
    maxX,
    maxY,
  };
}

export interface DrawReachablePerimeterOptions {
  tiles: ReadonlyArray<GridPos & { crossesFlank?: boolean }>;
  geometry: ReachablePerimeterGeometry;
  factionColor: string;
  originX: number;
  originY: number;
  tileW: number;
  tileH: number;
  canvasW?: number;
  canvasH?: number;
}

function traceLoops(
  ctx: CanvasRenderingContext2D,
  loops: readonly VertexPoint[][],
  originX: number,
  originY: number,
  tileW: number,
  tileH: number
): void {
  ctx.beginPath();
  for (const loop of loops) {
    if (loop.length < 3) continue;
    ctx.moveTo(originX + loop[0].x * tileW, originY + loop[0].y * tileH);
    for (let i = 1; i < loop.length; i++) {
      ctx.lineTo(originX + loop[i].x * tileW, originY + loop[i].y * tileH);
    }
    ctx.closePath();
  }
}

/**
 * Renders the translucent reachable tile fill, faint shared interior dividers, and the
 * 3-layer high-contrast perimeter outline:
 *   outside -> dark navy hairline (#0B1A2E) -> bold faction stroke -> inner white glow
 */
export function drawReachablePerimeterToContext(
  ctx: CanvasRenderingContext2D,
  opts: DrawReachablePerimeterOptions
): void {
  const { tiles, geometry, factionColor, originX, originY, tileW, tileH } = opts;
  if (tiles.length === 0) return;

  const cw = opts.canvasW ?? ctx.canvas.width;
  const ch = opts.canvasH ?? ctx.canvas.height;
  const unit = Math.min(tileW, tileH);

  // Deduplicate tiles for clip/fill accuracy (overlap causes double-alpha darkening)
  const seen = new Set<string>();
  const uniqueTiles: Array<GridPos & { crossesFlank?: boolean }> = [];
  for (const t of tiles) {
    const k = `${t.x},${t.y}`;
    if (seen.has(k)) continue;
    seen.add(k);
    uniqueTiles.push(t);
  }

  // 1. Translucent light-blue interior fill (subtle warm amber tint for flank-crossing tiles)
  for (const t of uniqueTiles) {
    const rx = originX + t.x * tileW;
    const ry = originY + t.y * tileH;
    ctx.fillStyle = t.crossesFlank ? 'rgba(245, 158, 11, 0.26)' : 'rgba(56, 189, 248, 0.24)';
    ctx.fillRect(rx, ry, tileW + 0.35, tileH + 0.35);
  }

  // 2. Faint shared interior grid edges between adjacent reachable tiles
  if (geometry.interiorEdges.length > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.20)';
    ctx.lineWidth = Math.max(1, unit * 0.022);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    for (const e of geometry.interiorEdges) {
      ctx.moveTo(originX + e.x1 * tileW, originY + e.y1 * tileH);
      ctx.lineTo(originX + e.x2 * tileW, originY + e.y2 * tileH);
    }
    ctx.stroke();
    ctx.restore();
  }

  if (geometry.loops.length === 0) return;

  const outerHairlineWidth = Math.max(4, unit * 0.185);
  const innerWhiteWidth = Math.max(3.5, unit * 0.16);
  const mainFactionWidth = Math.max(2.5, unit * 0.098);

  // 3. Layer 1 (OUTSIDE): dark navy hairline (#0B1A2E) clipped strictly outside reachable tiles
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cw, ch);
  for (const t of uniqueTiles) {
    ctx.rect(originX + t.x * tileW, originY + t.y * tileH, tileW, tileH);
  }
  ctx.clip('evenodd');
  traceLoops(ctx, geometry.loops, originX, originY, tileW, tileH);
  ctx.strokeStyle = 'rgba(11, 26, 46, 0.96)';
  ctx.lineWidth = outerHairlineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // 4. Layer 3 (INSIDE): crisp inner white glow edge clipped strictly inside reachable tiles
  ctx.save();
  ctx.beginPath();
  for (const t of uniqueTiles) {
    ctx.rect(originX + t.x * tileW, originY + t.y * tileH, tileW, tileH);
  }
  ctx.clip();
  traceLoops(ctx, geometry.loops, originX, originY, tileW, tileH);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = innerWhiteWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255, 255, 255, 0.65)';
  ctx.shadowBlur = Math.max(2, unit * 0.06);
  ctx.stroke();
  ctx.restore();

  // 5. Layer 2 (CENTER): bold faction-colored primary stroke with rounded corners
  ctx.save();
  traceLoops(ctx, geometry.loops, originX, originY, tileW, tileH);
  ctx.strokeStyle = factionColor;
  ctx.lineWidth = mainFactionWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = factionColor;
  ctx.shadowBlur = Math.max(2, unit * 0.05);
  ctx.stroke();
  ctx.restore();
}
