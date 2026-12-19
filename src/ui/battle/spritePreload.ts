import { assetUrl } from '../../core/dataLoader';
import type { SpriteIndex } from '../../core/types';

const DEFAULT_PRELOAD_TIMEOUT_MS = 3000;

/**
 * Persistent in-memory cache of preloaded + decoded image URLs.
 * Once a URL resolves `true`, future calls return immediately with zero network/decode wait.
 */
const decodedUrlSet = new Set<string>();
const inflightMap = new Map<string, Promise<boolean>>();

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

  const existing = inflightMap.get(url);
  if (existing) {
    return existing;
  }

  const promise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      inflightMap.delete(url);
      if (ok) decodedUrlSet.add(url);
      resolve(ok);
    };

    const timerId = window.setTimeout(() => finish(false), Math.max(250, timeoutMs));

    const img = new Image();
    img.decoding = 'sync';

    const handleLoaded = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => {
            // Some browsers reject decode() on already-valid cached images; accept if naturalWidth > 0
            finish(img.naturalWidth > 0);
          });
      } else {
        finish(img.naturalWidth > 0);
      }
    };

    img.onload = handleLoaded;
    img.onerror = () => finish(false);
    img.src = url;

    // Handle synchronous browser memory-cache hits cleanly
    if (img.complete && img.naturalWidth > 0) {
      handleLoaded();
    }
  });

  inflightMap.set(url, promise);
  return promise;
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
 * Low-priority background prewarmer for all sprites of units present in an active match
 * (including Goddess Human, Hyperscale, Hyperscale Attack, and Ultimate Cut-In art).
 */
export function prewarmMatchSprites(
  units: ReadonlyArray<{ defId: string }>,
  spriteIndex: SpriteIndex | null
): void {
  if (!spriteIndex || typeof Image === 'undefined') return;
  const urls: string[] = [];
  const seenDefIds = new Set<string>();

  for (const unit of units) {
    if (seenDefIds.has(unit.defId)) continue;
    seenDefIds.add(unit.defId);
    const entry = spriteIndex.sprites[unit.defId];
    if (!entry) continue;
    if (entry.idle) urls.push(entry.idle);
    if (entry.attack) urls.push(entry.attack);
    if (entry.reaction) urls.push(entry.reaction);
    if (entry.hyperscaleIdle) urls.push(entry.hyperscaleIdle);
    if (entry.hyperscaleAttack) urls.push(entry.hyperscaleAttack);
    if (entry.hyperscaleCutin) urls.push(entry.hyperscaleCutin);
  }

  if (urls.length === 0) return;

  // Stagger prewarming slightly so initial board render gets top priority
  const startWarm = () => {
    for (const rel of urls) {
      void preloadAndDecodeImage(rel, 6000);
    }
  };

  if (typeof window !== 'undefined') {
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(startWarm, { timeout: 1200 });
    } else {
      globalThis.setTimeout(startWarm, 180);
    }
  }
}
