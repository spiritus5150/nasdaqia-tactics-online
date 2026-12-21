/**
 * Nasdaqia Tactics Online v1 — Local Replay History & Base64url Share Codes
 */

import { deserializeReplay, serializeReplay } from '../core';
import type { ReplayLog } from '../core';

export const REPLAY_STORAGE_KEY = 'nasdaqia_recent_replays_v1';
export const MAX_SAVED_REPLAYS = 12;

function isValidSavedReplay(r: unknown): r is ReplayLog {
  if (!r || typeof r !== 'object') return false;
  const candidate = r as Partial<ReplayLog>;
  return (
    typeof candidate.matchId === 'string' &&
    candidate.matchId.length > 0 &&
    typeof candidate.matchSeed === 'number' &&
    Number.isFinite(candidate.matchSeed) &&
    Boolean(candidate.rules) &&
    typeof candidate.rules === 'object' &&
    typeof candidate.rules.mapId === 'string' &&
    typeof candidate.rules.tier === 'string' &&
    Boolean(candidate.lockedMarketState) &&
    typeof candidate.lockedMarketState === 'object' &&
    Array.isArray(candidate.actions)
  );
}

export function loadSavedReplays(): ReplayLog[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(REPLAY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidSavedReplay);
  } catch {
    return [];
  }
}

export function saveReplayToHistory(replay: ReplayLog): ReplayLog[] {
  const existing = loadSavedReplays().filter((r) => r.matchId !== replay.matchId);
  const next = [replay, ...existing].slice(0, MAX_SAVED_REPLAYS);
  if (typeof window !== 'undefined' && window.localStorage) {
    while (next.length > 0) {
      try {
        window.localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(next));
        break;
      } catch {
        // Evict oldest replay and retry on QuotaExceededError
        next.pop();
      }
    }
  }
  return next;
}

export function deleteSavedReplay(matchId: string): ReplayLog[] {
  const next = loadSavedReplays().filter((r) => r.matchId !== matchId);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

export function encodeReplayShareCode(replay: ReplayLog): string {
  const json = serializeReplay(replay);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeReplayShareCode(code: string): ReplayLog | null {
  const clean = code.trim();
  if (!clean) return null;
  try {
    if (clean.startsWith('{')) {
      return deserializeReplay(clean);
    }
    const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return deserializeReplay(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
