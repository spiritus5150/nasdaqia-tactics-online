/**
 * Nasdaqia Tactics Online v1 — Room Lobby, Share Links, Commit-Reveal & Rematch State
 *
 * Implements:
 * - 4-character non-ambiguous room codes (excludes 0/O/1/I/L)
 * - Deterministic PeerJS room ID namespacing (`nasdaqia-tactics-v1-<CODE>`)
 * - Shareable `?room=WXYZ` deep-link builder & parser (subpath-safe for GitHub Pages)
 * - SHA-256 Commit-Reveal blind pick helpers (`crypto.subtle` + pure-JS fallback)
 * - Match setup negotiation payload & rematch turn-alternation state machine
 * - Shared heartbeat, timeout, and payload safety constants
 */

import { stableStringify } from '../core/packets';
import type { MatchRules, PlayerId } from '../core/types';

// ---------------------------------------------------------------------------
// Room Code Constants & Helpers
// ---------------------------------------------------------------------------

/** 31-symbol alphabet strictly excluding ambiguous glyphs `0`, `O`, `1`, `I`, `L`. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;
export const PEER_ID_PREFIX = 'nasdaqia-tactics-v1-';
export const ROOM_QUERY_PARAM = 'room';
export const COMMIT_DOMAIN_PREFIX = 'nasdaqia-commit-v1';

const ROOM_CODE_REGEX = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export const NETPLAY_TIMINGS = {
  PING_INTERVAL_MS: 5_000,
  PONG_TIMEOUT_MS: 15_000,
  CONNECT_TIMEOUT_MS: 15_000,
  RECONNECT_MAX_ATTEMPTS: 3,
  RECONNECT_BASE_DELAY_MS: 1_000,
  RECONNECT_BACKOFF_FACTOR: 2,
  BLIND_PICK_TIMEOUT_MS: 60_000,
  MAX_ENVELOPE_BYTES: 262_144,
  MAX_JSON_DEPTH: 32,
  MAX_EMOTE_LENGTH: 64,
} as const;

export type PeerRole = 'host' | 'guest';

export function normalizeRoomCode(raw: string): string {
  const upper = raw.trim().toUpperCase();
  let out = '';
  for (let i = 0; i < upper.length; i++) {
    const ch = upper[i];
    if (ROOM_CODE_ALPHABET.includes(ch)) {
      out += ch;
      if (out.length === ROOM_CODE_LENGTH) break;
    }
  }
  return out;
}

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_REGEX.test(code);
}

/**
 * Generates a 4-character non-ambiguous room code.
 * Uses `crypto.getRandomValues` when no custom RNG callback is provided.
 */
export function generateRoomCode(rng?: () => number): string {
  const len = ROOM_CODE_ALPHABET.length;
  let code = '';

  if (!rng && typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint8Array(ROOM_CODE_LENGTH * 2);
    let idx = buf.length;
    // Rejection sampling avoids modulo bias across the 31-character alphabet.
    const limit = Math.floor(256 / len) * len;
    while (code.length < ROOM_CODE_LENGTH) {
      if (idx >= buf.length) {
        globalThis.crypto.getRandomValues(buf);
        idx = 0;
      }
      const byte = buf[idx++];
      if (byte < limit) {
        code += ROOM_CODE_ALPHABET[byte % len];
      }
    }
    return code;
  }

  const next = rng ?? Math.random;
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const sample = Math.max(0, Math.min(0.999999999, next()));
    code += ROOM_CODE_ALPHABET[Math.floor(sample * len)];
  }
  return code;
}

export function buildPeerId(roomCode: string): string {
  const normalized = roomCode.trim().toUpperCase();
  if (!isValidRoomCode(normalized)) {
    throw new Error(
      `Invalid room code "${roomCode}": expected ${ROOM_CODE_LENGTH} characters from ${ROOM_CODE_ALPHABET}`
    );
  }
  return `${PEER_ID_PREFIX}${normalized}`;
}

export function parseRoomCodeFromPeerId(peerId: string): string | null {
  if (!peerId.startsWith(PEER_ID_PREFIX)) return null;
  const candidate = peerId.slice(PEER_ID_PREFIX.length).toUpperCase();
  return isValidRoomCode(candidate) ? candidate : null;
}

/**
 * Builds a shareable `?room=WXYZ` deep link preserving subpaths (e.g. GitHub Pages).
 */
export function buildRoomShareUrl(code: string, baseUrl?: string): string {
  const normalized = code.trim().toUpperCase();
  if (!isValidRoomCode(normalized)) {
    throw new Error(`Invalid room code "${code}" for share URL`);
  }

  const rawBase =
    baseUrl ??
    (typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : 'https://localhost/');

  const url = new URL(rawBase);
  url.searchParams.set(ROOM_QUERY_PARAM, normalized);
  url.hash = '';
  return url.toString();
}

/**
 * Parses and validates `?room=WXYZ` from a full URL, query string, or `window.location`.
 */
export function parseRoomCodeFromUrl(urlOrSearch?: string): string | null {
  const source =
    urlOrSearch ??
    (typeof window !== 'undefined' && window.location?.href
      ? window.location.href
      : '');
  if (!source) return null;

  let rawParam: string | null = null;
  try {
    if (source.startsWith('?')) {
      rawParam = new URLSearchParams(source).get(ROOM_QUERY_PARAM);
    } else if (/^https?:\/\//i.test(source)) {
      rawParam = new URL(source).searchParams.get(ROOM_QUERY_PARAM);
    } else if (source.includes('?')) {
      const qs = source.slice(source.indexOf('?'));
      const cleanQs = qs.includes('#') ? qs.slice(0, qs.indexOf('#')) : qs;
      rawParam = new URLSearchParams(cleanQs).get(ROOM_QUERY_PARAM);
    } else {
      rawParam = new URLSearchParams(source).get(ROOM_QUERY_PARAM);
    }
  } catch {
    return null;
  }

  if (!rawParam) return null;
  const candidate = rawParam.trim().toUpperCase();
  return isValidRoomCode(candidate) ? candidate : null;
}

// ---------------------------------------------------------------------------
// SHA-256 Commit-Reveal Blind Pick Protocol
// ---------------------------------------------------------------------------

// FIPS 180-4 round constants (first 32 bits of fractional parts of cube roots of primes)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function utf8Encode(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Pure-JS FIPS 180-4 SHA-256 implementation returning lowercase 64-char hex.
 * Used automatically whenever WebCrypto `crypto.subtle` is unavailable (e.g. HTTP LAN).
 */
export function sha256PureJs(message: Uint8Array): string {
  const bitLen = message.length * 8;
  const paddedLen = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = utf8Encode(input);
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const bufferCopy = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bufferCopy);
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256PureJs(bytes);
}

export function generateCommitNonce(byteLength = 16): string {
  const safeLen = Math.max(8, Math.min(64, Math.floor(byteLength)));
  const bytes = new Uint8Array(safeLen);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }
  for (let i = 0; i < safeLen; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytesToHex(bytes);
}

export function canonicalizeCommitPayload(secretPayload: unknown): string {
  return typeof secretPayload === 'string'
    ? secretPayload
    : stableStringify(secretPayload);
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (na.length !== nb.length) return false;
  let diff = 0;
  for (let i = 0; i < na.length; i++) {
    diff |= na.charCodeAt(i) ^ nb.charCodeAt(i);
  }
  return diff === 0;
}

export function isValidCommitHash(hash: string): boolean {
  return SHA256_HEX_REGEX.test(hash);
}

/**
 * Computes `SHA-256("nasdaqia-commit-v1:" + nonce + ":" + canonicalPayload)`.
 */
export async function createCommitHash(
  secretPayload: unknown,
  nonce: string
): Promise<string> {
  if (!nonce || nonce.length < 4) {
    throw new Error('Commit nonce must be at least 4 characters');
  }
  const canonical = canonicalizeCommitPayload(secretPayload);
  return sha256Hex(`${COMMIT_DOMAIN_PREFIX}:${nonce}:${canonical}`);
}

/**
 * Verifies a revealed secret payload and nonce against a previously committed SHA-256 hash.
 */
export async function verifyCommitHash(
  expectedHash: string,
  secretPayload: unknown,
  nonce: string
): Promise<boolean> {
  if (!isValidCommitHash(expectedHash) || !nonce) return false;
  const computed = await createCommitHash(secretPayload, nonce);
  return timingSafeHexEqual(expectedHash, computed);
}

export interface BlindCommitRecord<T = unknown> {
  hash: string;
  nonce: string;
  payload: T;
  createdAtMs: number;
}

export async function createCommitRecord<T>(
  payload: T,
  nonce?: string
): Promise<BlindCommitRecord<T>> {
  const chosenNonce = nonce ?? generateCommitNonce(16);
  const hash = await createCommitHash(payload, chosenNonce);
  return {
    hash,
    nonce: chosenNonce,
    payload,
    createdAtMs: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Match Setup Negotiation & Rematch / Turn-Alternation State Machine
// ---------------------------------------------------------------------------

export interface MatchNegotiationConfig {
  rules: MatchRules;
  matchSeed: number;
  hostPlayer: PlayerId;
  version: string;
  lockedMarketDate?: string;
}

export type RematchStatus =
  | 'idle'
  | 'pending_host'
  | 'pending_guest'
  | 'accepted'
  | 'declined';

export interface RematchState {
  matchNumber: number;
  hostSeat: PlayerId;
  guestSeat: PlayerId;
  hostOffered: boolean;
  guestOffered: boolean;
  lastMatchSeed: number;
  nextMatchSeed: number | null;
  status: RematchStatus;
}

export function deriveNextMatchSeed(prevSeed: number, matchNumber: number): number {
  let x = (prevSeed ^ Math.imul(matchNumber + 1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

export function createRematchState(
  initialSeed = 1,
  initialHostSeat: PlayerId = 'p1'
): RematchState {
  return {
    matchNumber: 1,
    hostSeat: initialHostSeat,
    guestSeat: initialHostSeat === 'p1' ? 'p2' : 'p1',
    hostOffered: false,
    guestOffered: false,
    lastMatchSeed: initialSeed >>> 0,
    nextMatchSeed: null,
    status: 'idle',
  };
}

export function getPlayerForRole(state: RematchState, role: PeerRole): PlayerId {
  return role === 'host' ? state.hostSeat : state.guestSeat;
}

/**
 * Records a rematch offer from `host` or `guest`.
 * When both peers offer, status becomes `'accepted'` and a deterministic `nextMatchSeed` is locked.
 */
export function offerRematch(
  state: RematchState,
  fromRole: PeerRole,
  suggestedSeed?: number
): RematchState {
  const hostOffered = state.hostOffered || fromRole === 'host';
  const guestOffered = state.guestOffered || fromRole === 'guest';
  const bothReady = hostOffered && guestOffered;
  const nextSeed =
    state.nextMatchSeed ??
    (suggestedSeed !== undefined
      ? suggestedSeed >>> 0
      : deriveNextMatchSeed(state.lastMatchSeed, state.matchNumber));

  return {
    ...state,
    hostOffered,
    guestOffered,
    nextMatchSeed: bothReady ? nextSeed : state.nextMatchSeed,
    status: bothReady
      ? 'accepted'
      : hostOffered
        ? 'pending_guest'
        : 'pending_host',
  };
}

export function declineRematch(state: RematchState): RematchState {
  return {
    ...state,
    hostOffered: false,
    guestOffered: false,
    nextMatchSeed: null,
    status: 'declined',
  };
}

/**
 * Advances to the next match after an accepted rematch, strictly alternating
 * which peer controls `p1` (first turn) vs `p2`.
 */
export function advanceToRematch(
  state: RematchState,
  explicitSeed?: number
): RematchState {
  if (state.status !== 'accepted') {
    throw new Error(`Cannot advance rematch from status "${state.status}"`);
  }
  const nextHostSeat: PlayerId = state.hostSeat === 'p1' ? 'p2' : 'p1';
  const seed =
    explicitSeed !== undefined
      ? explicitSeed >>> 0
      : state.nextMatchSeed ?? deriveNextMatchSeed(state.lastMatchSeed, state.matchNumber);
  return {
    matchNumber: state.matchNumber + 1,
    hostSeat: nextHostSeat,
    guestSeat: nextHostSeat === 'p1' ? 'p2' : 'p1',
    hostOffered: false,
    guestOffered: false,
    lastMatchSeed: seed,
    nextMatchSeed: null,
    status: 'idle',
  };
}
