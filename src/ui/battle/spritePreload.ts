import { assetUrl } from '../../core/dataLoader';
import type { SpriteIndex } from '../../core/types';

const DEFAULT_PRELOAD_TIMEOUT_MS = 1500;

function isCrossOriginUrl(url: string): boolean {
  if (typeof window === 'undefined' || !window.location?.href) return false;
  try {
    return new URL(url, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Persistent in-memory cache of preloaded + decoded image URLs and their
 * decoded HTMLImageElement instances (shared between DOM clash theater and
 * Three.js StandeeManager so there is zero double-fetch or decode lag).
 */
const decodedUrlSet = new Set<string>();
const decodedImageMap = new Map<string, HTMLImageElement>();
/**
 * Untimed in-flight Image load promises: never aborted by JS timers so a
 * main-thread stall (e.g., WebGL shader compilation under SwiftShader or
 * slower mobile GPUs) cannot discard an HTTP 200 `img.onload` or prevent
 * `decodedImageMap` from populating once the main thread unblocks.
 */
const inflightRawImageMap = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * Resolves a relative asset path (`assets/sprites/...`) with `import.meta.env.BASE_URL`
 * while avoiding double-prefixing if already resolved or absolute.
 */
export function resolveBattleAsset(rel: string): string {
  if (/^(?:https?:|data:|blob:)/i.test(rel)) return rel;
  const base = import.meta.env?.BASE_URL ?? '/';
  if (base !== '/' && rel.startsWith(base)) return rel;
  return assetUrl(rel);
}

/**
 * Checks synchronously whether a resolved URL has already been preloaded & decoded.
 */
export function isBattleImageDecoded(relOrUrl: string | null | undefined): boolean {
  if (!relOrUrl) return true;
  return decodedUrlSet.has(resolveBattleAsset(relOrUrl));
}

/**
 * Returns the cached decoded HTMLImageElement synchronously if already loaded & decoded,
 * or null if not yet ready. Used by StandeeManager to create WebGL textures synchronously
 * with zero double-fetch and zero placeholder flash.
 */
export function getDecodedBattleImage(
  relOrUrl: string | null | undefined
): HTMLImageElement | null {
  if (!relOrUrl) return null;
  const img = decodedImageMap.get(resolveBattleAsset(relOrUrl));
  if (!img) return null;
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/**
 * Test-only helper to clear the in-memory decoded image cache between isolated unit tests.
 */
export function clearDecodedBattleImageCache(): void {
  decodedUrlSet.clear();
  decodedImageMap.clear();
  inflightRawImageMap.clear();
}

function getOrStartRawImageLoad(url: string): Promise<HTMLImageElement | null> {
  const cachedImg = decodedImageMap.get(url);
  if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
    return Promise.resolve(cachedImg);
  }
  if (typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  const existing = inflightRawImageMap.get(url);
  if (existing) {
    return existing;
  }

  const rawPromise = new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, imgEl: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      inflightRawImageMap.delete(url);
      if (ok && imgEl) {
        decodedUrlSet.add(url);
        decodedImageMap.set(url, imgEl);
        resolve(imgEl);
      } else {
        resolve(null);
      }
    };

    const img = new Image();
    if (!/^(?:data:|blob:)/i.test(url) && isCrossOriginUrl(url)) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';

    const handleLoaded = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true, img))
          .catch(() => {
            // Some browsers reject decode() on already-valid cached images; accept if naturalWidth > 0
            finish(img.naturalWidth > 0, img.naturalWidth > 0 ? img : null);
          });
      } else {
        const ok = img.naturalWidth > 0;
        finish(ok, ok ? img : null);
      }
    };

    img.onload = handleLoaded;
    img.onerror = () => finish(false, null);
    img.src = url;

    // Handle synchronous browser memory-cache hits cleanly
    if (img.complete && img.naturalWidth > 0) {
      handleLoaded();
    }
  });

  inflightRawImageMap.set(url, rawPromise);
  return rawPromise;
}

/**
 * Loads and decodes a single image URL, resolving the decoded HTMLImageElement
 * on success or null on error/timeout. Deduplicates concurrent requests across
 * DOM preloaders and Three.js StandeeManager.
 *
 * Pass `timeoutMs = 0` (default) for background/StandeeManager prewarming so
 * main-thread shader compiles never spuriously abort an in-flight image load.
 * Even when a caller supplies a finite `timeoutMs > 0` (e.g., blocking theater
 * UI gates), the underlying image load continues in the background and still
 * populates `decodedImageMap` when `onload` completes.
 */
export function loadDecodedBattleImage(
  relOrUrl: string,
  timeoutMs = 0
): Promise<HTMLImageElement | null> {
  const url = resolveBattleAsset(relOrUrl);
  const rawPromise = getOrStartRawImageLoad(url);
  if (timeoutMs <= 0) {
    return rawPromise;
  }

  return new Promise<HTMLImageElement | null>((resolve) => {
    let done = false;
    const timerId = globalThis.setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, Math.max(250, timeoutMs));

    rawPromise.then((img) => {
      if (done) return;
      done = true;
      globalThis.clearTimeout(timerId);
      resolve(img);
    });
  });
}

/**
 * Loads and decodes a single image URL, resolving `true` on decode or `false` on error/timeout.
 */
export function preloadAndDecodeImage(
  relOrUrl: string,
  timeoutMs = DEFAULT_PRELOAD_TIMEOUT_MS
): Promise<boolean> {
  const url = resolveBattleAsset(relOrUrl);
  if (decodedUrlSet.has(url)) {
    return Promise.resolve(true);
  }
  if (typeof Image === 'undefined') {
    return Promise.resolve(true);
  }
  return loadDecodedBattleImage(url, timeoutMs).then((img) => img !== null);
}

/**
 * Deduplicates, loads, and decodes a batch of asset paths before animations start.
 */
export async function preloadAndDecodeImages(
  rels: ReadonlyArray<string | null | undefined>,
  timeoutMs = DEFAULT_PRELOAD_TIMEOUT_MS
): Promise<void> {
  const uniqueUrls = new Set<string>();
  for (const rel of rels) {
    if (!rel) continue;
    const url = resolveBattleAsset(rel);
    if (!decodedUrlSet.has(url)) {
      uniqueUrls.add(url);
    }
  }
  if (uniqueUrls.size === 0) return;

  await Promise.all(
    Array.from(uniqueUrls).map((url) => preloadAndDecodeImage(url, timeoutMs))
  );
}

/**
 * Eager prewarmer for all sprites of units present in an active match:
 * - Starts board standee `idle` + Goddess `hyperscaleIdle` + Metty `MET-TOK-1`
 *   immediately with zero delay and untimed loading so Forecast of War reveals
 *   and transforms never flash or time out during shader compilation.
 * - Prewarms battle clash `attack`, `reaction`, `hyperscaleAttack`, `hyperscaleReaction`,
 *   and `hyperscaleCutin` sprites right behind them.
 */
export function prewarmMatchSprites(
  units: ReadonlyArray<{ defId: string; faction?: string }>,
  spriteIndex: SpriteIndex | null
): void {
  if (!spriteIndex || typeof Image === 'undefined') return;
  const priorityUrls: string[] = [];
  const secondaryUrls: string[] = [];
  const seenDefIds = new Set<string>();
  let hasMetty = false;

  const collectEntry = (defId: string) => {
    if (seenDefIds.has(defId)) return;
    seenDefIds.add(defId);
    const entry = spriteIndex.sprites[defId];
    if (!entry) return;
    if (entry.idle) priorityUrls.push(entry.idle);
    if (entry.hyperscaleIdle) priorityUrls.push(entry.hyperscaleIdle);
    if (entry.attack) secondaryUrls.push(entry.attack);
    if (entry.reaction) secondaryUrls.push(entry.reaction);
    if (entry.hyperscaleAttack) secondaryUrls.push(entry.hyperscaleAttack);
    if (entry.hyperscaleReaction) secondaryUrls.push(entry.hyperscaleReaction);
    if (entry.hyperscaleCutin) secondaryUrls.push(entry.hyperscaleCutin);
    if (entry.modelVariants) {
      for (const key of ['2', '1'] as const) {
        const variant = entry.modelVariants[key];
        if (!variant) continue;
        if (variant.idle) priorityUrls.push(variant.idle);
        if (variant.attack) secondaryUrls.push(variant.attack);
        if (variant.reaction) secondaryUrls.push(variant.reaction);
      }
    }
  };

  for (const unit of units) {
    if (
      unit.faction === 'Metty' ||
      unit.defId === 'MET-GOD-1' ||
      unit.defId.startsWith('MET-')
    ) {
      hasMetty = true;
    }
    collectEntry(unit.defId);
  }

  if (hasMetty) {
    collectEntry('MET-TOK-1');
  }

  // Immediate zero-delay, untimed fetch + decode for standee idle & hyperscaleIdle art
  for (const rel of priorityUrls) {
    void loadDecodedBattleImage(rel, 0);
  }

  if (secondaryUrls.length === 0) return;

  // Queue clash & cut-in sprites right behind standee priority sprites
  const startSecondary = () => {
    for (const rel of secondaryUrls) {
      void loadDecodedBattleImage(rel, 0);
    }
  };

  if (typeof window !== 'undefined') {
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(startSecondary, { timeout: 250 });
    } else {
      globalThis.setTimeout(startSecondary, 30);
    }
  } else {
    startSecondary();
  }
}
