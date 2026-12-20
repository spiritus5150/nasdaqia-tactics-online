/**
 * Nasdaqia Tactics Online — Seasonal Main Menu Snow (v1.0)
 *
 * Automatically enables subtle falling snowflakes on the entry & main menu
 * screens throughout December (Dec 1 – Dec 31) and turns off automatically
 * starting January 1.
 *
 * Features:
 * - Zero dependencies, single TypeScript ES module
 * - Purely non-interactive (`pointer-events: none`) canvas overlay
 * - Auto-scales for mobile/desktop + Retina displays (DPR capped at 2)
 * - Respects `prefers-reduced-motion: reduce`, in-game Reduced Motion pref,
 *   and pauses automatically on hidden tabs (`visibilitychange`)
 * - Clean `mountMenuSnow(container, options)` lifecycle (`start`, `stop`, `destroy`)
 */

export interface MenuSnowOptions {
  forceEnable?: boolean;
  date?: Date | string | number;
  zIndex?: number;
  maxFlakesDesktop?: number;
  maxFlakesMobile?: number;
  minRadius?: number;
  maxRadius?: number;
  minSpeed?: number;
  maxSpeed?: number;
  color?: string;
  minOpacity?: number;
  maxOpacity?: number;
  reducedMotion?: boolean;
}

export interface MenuSnowController {
  readonly isActive: boolean;
  start(): void;
  stop(): void;
  destroy(): void;
}

interface Snowflake {
  x: number;
  y: number;
  r: number;
  vy: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  opacity: number;
}

/**
 * Returns true during December (month index 11), false starting January 1 (0) through November (10).
 * Uses the player's local calendar date by default.
 */
export function isSnowSeason(date: Date | string | number = new Date()): boolean {
  const d = date instanceof Date ? date : new Date(date);
  return !Number.isNaN(d.getTime()) && d.getMonth() === 11;
}

/**
 * Mount a lightweight falling-snow canvas overlay inside `container` (defaults to `document.body`).
 * No-ops cleanly outside December unless `options.forceEnable` is true.
 */
export function mountMenuSnow(
  container: HTMLElement | null = null,
  options: MenuSnowOptions = {}
): MenuSnowController {
  const {
    forceEnable = false,
    date = new Date(),
    zIndex = 5,
    maxFlakesDesktop = 55,
    maxFlakesMobile = 28,
    minRadius = 1.2,
    maxRadius = 3.4,
    minSpeed = 18,
    maxSpeed = 48,
    color = '255, 255, 255',
    minOpacity = 0.28,
    maxOpacity = 0.82,
    reducedMotion: reducedMotionOpt = false,
  } = options;

  const activeByDate = forceEnable || isSnowSeason(date);
  const hasDOM = typeof window !== 'undefined' && typeof document !== 'undefined';
  const prefersReducedMotion =
    reducedMotionOpt ||
    (hasDOM &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const noop: MenuSnowController = {
    isActive: false,
    start() {},
    stop() {},
    destroy() {},
  };

  if (!hasDOM || !activeByDate || prefersReducedMotion) {
    return noop;
  }

  const host = container ?? document.body;
  const isBody = host === document.body;

  // Ensure positioned container when mounting inside a specific menu element
  const prevPosition = host.style.position;
  if (!isBody && window.getComputedStyle(host).position === 'static') {
    host.style.position = 'relative';
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'nasdaqia-menu-snow';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('data-testid', 'menu-snow-canvas');
  Object.assign(canvas.style, {
    position: isBody ? 'fixed' : 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: String(zIndex),
  });

  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    if (!isBody && prevPosition === '') host.style.position = '';
    return noop;
  }

  let width = 0;
  let height = 0;
  let flakes: Snowflake[] = [];
  let rafId: number | null = null;
  let running = false;
  let lastTime = 0;

  function rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }

  function createFlake(randomY = false): Snowflake {
    const radius = rand(minRadius, maxRadius);
    // Larger flakes fall slightly faster for subtle depth parallax
    const depthRatio = (radius - minRadius) / Math.max(0.01, maxRadius - minRadius);
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -radius * 2,
      r: radius,
      vy: minSpeed + depthRatio * (maxSpeed - minSpeed) + rand(-4, 4),
      driftAmp: rand(8, 22),
      driftFreq: rand(0.4, 1.1),
      phase: Math.random() * Math.PI * 2,
      opacity: rand(minOpacity, maxOpacity),
    };
  }

  function resize(): void {
    const rect = isBody
      ? { width: window.innerWidth, height: window.innerHeight }
      : host.getBoundingClientRect();

    width = Math.max(1, Math.floor(rect.width));
    height = Math.max(1, Math.floor(rect.height));

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = width < 768 ? maxFlakesMobile : maxFlakesDesktop;
    if (flakes.length === 0) {
      flakes = Array.from({ length: targetCount }, () => createFlake(true));
    } else if (flakes.length < targetCount) {
      while (flakes.length < targetCount) flakes.push(createFlake(true));
    } else if (flakes.length > targetCount) {
      flakes.length = targetCount;
    }
  }

  function tick(ts: number): void {
    if (!running) return;
    if (!lastTime) lastTime = ts;
    const dt = Math.min((ts - lastTime) / 1000, 0.05); // clamp dt on tab resume
    lastTime = ts;

    ctx!.clearRect(0, 0, width, height);

    const tSec = ts / 1000;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.vy * dt;
      const swayX = Math.sin(tSec * f.driftFreq + f.phase) * f.driftAmp * dt;
      f.x += swayX;

      if (f.y - f.r > height) {
        flakes[i] = createFlake(false);
        continue;
      }
      if (f.x < -f.r * 2) f.x = width + f.r;
      if (f.x > width + f.r * 2) f.x = -f.r;

      ctx!.beginPath();
      ctx!.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx!.fillStyle = `rgba(${color}, ${f.opacity.toFixed(2)})`;
      ctx!.fill();
    }

    rafId = window.requestAnimationFrame(tick);
  }

  function start(): void {
    if (running) return;
    running = true;
    lastTime = 0;
    rafId = window.requestAnimationFrame(tick);
  }

  function stop(): void {
    running = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function handleVisibilityChange(): void {
    if (document.hidden) {
      stop();
    } else {
      start();
    }
  }

  function destroy(): void {
    stop();
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    if (!isBody && prevPosition === '') {
      host.style.position = '';
    }
  }

  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  start();

  return {
    isActive: true,
    start,
    stop,
    destroy,
  };
}
