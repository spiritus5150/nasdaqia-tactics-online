/**
 * Nasdaqia Tactics Online — Zero-Dependency Firestore REST Live Market State Reader
 *
 * Reads the publicly readable `config/market_state` document written by the
 * Firebase Cloud Functions v2 scheduled market feed (`functions/marketSync.js`)
 * via Firestore's public REST API so the ~1.6 MB Firebase JS SDK stays out of
 * the initial entry bundle (PF-01 / PF-12) and offline/blocked environments do
 * not emit `@firebase/firestore` WebChannel console errors.
 */

import firebaseConfig from '../../firebase-applet-config.json';
import { validateMarketState } from '../core/marketFeed';
import type { MarketState } from '../core/types';

export const FIRESTORE_MARKET_STATE_URL = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  firebaseConfig.projectId
)}/databases/${encodeURIComponent(
  firebaseConfig.firestoreDatabaseId || '(default)'
)}/documents/config/market_state`;

export interface ReadFirestoreMarketStateOptions {
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  url?: string;
}

export function decodeFirestoreRestValue(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  const v = raw as Record<string, unknown>;

  if ('stringValue' in v) return String(v.stringValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('mapValue' in v) {
    const mapObj = v.mapValue as { fields?: Record<string, unknown> } | undefined;
    const fields = mapObj?.fields ?? {};
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(fields)) {
      out[key] = decodeFirestoreRestValue(val);
    }
    return out;
  }
  if ('arrayValue' in v) {
    const arrObj = v.arrayValue as { values?: unknown[] } | undefined;
    const values = Array.isArray(arrObj?.values) ? arrObj.values : [];
    return values.map((item) => decodeFirestoreRestValue(item));
  }
  return undefined;
}

export function decodeFirestoreRestDocument(doc: unknown): Record<string, unknown> | null {
  if (!doc || typeof doc !== 'object') return null;
  const fields = (doc as { fields?: unknown }).fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields as Record<string, unknown>)) {
    out[key] = decodeFirestoreRestValue(val);
  }
  return out;
}

export async function readFirestoreMarketState(
  options?: ReadFirestoreMarketStateOptions
): Promise<MarketState | null> {
  const timeoutMs = Math.max(250, options?.timeoutMs ?? 3500);
  const fetcher = options?.fetchFn ?? globalThis.fetch;
  const url = options?.url ?? FIRESTORE_MARKET_STATE_URL;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetcher(url, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    const decoded = decodeFirestoreRestDocument(json);
    if (!decoded) return null;
    return validateMarketState(decoded) ? decoded : null;
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
