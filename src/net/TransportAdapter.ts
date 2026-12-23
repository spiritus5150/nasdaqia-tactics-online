/**
 * Nasdaqia Tactics Online v1 — Transport Adapter Contract & Validated Wire Envelopes
 *
 * Re-exports `NetTransport` / `TransportAdapter` from `src/state/transportBridge.ts`
 * so PeerJS (v1), LocalHotseat, and a future v1.1 WebSocket / Cloudflare Durable Objects
 * server plug into the exact same interface.
 *
 * Every envelope carries `v: 1` (`WIRE_VERSION`) and passes strict schema validation
 * plus prototype-pollution & payload-size guards before dispatch.
 */

import {
  ACTION_PACKET_BYTES,
  ACTION_TYPE_CODES,
  decodeActionPacket,
  encodeActionPacket,
  hexToPacket,
  packetToHex,
} from '../core/packets';
import type { Action, GameState, PlayerId } from '../core/types';
import type {
  NetMessage,
  NetTransport,
  TransportAdapter,
  TransportFactory,
  TransportStatus,
} from '../state/transportBridge';
import {
  NETPLAY_TIMINGS,
  isValidCommitHash,
  isValidRoomCode,
} from './RoomLobby';
import type { MatchNegotiationConfig, PeerRole } from './RoomLobby';

export type {
  NetMessage,
  NetTransport,
  TransportAdapter,
  TransportFactory,
  TransportStatus,
};

export const WIRE_VERSION = 1 as const;
export const NETPLAY_PROTOCOL_VERSION = '1.0.0';

const PACKET_HEX_REGEX = new RegExp(`^[0-9a-f]{${ACTION_PACKET_BYTES * 2}}$`, 'i');
const STATE_HASH_HEX_REGEX = /^[0-9a-f]{16}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface DeployPlacement {
  unitId: string;
  x: number;
  y: number;
}

export interface WirePayloadMap {
  HELLO: {
    player: PlayerId;
    version: string;
  };
  MATCH_CONFIG: MatchNegotiationConfig;
  PICK_COMMIT: {
    player: PlayerId;
    hash: string;
  };
  PICK_REVEAL: {
    player: PlayerId;
    goddessId: string;
    nonce: string;
  };
  DRAFT_COMMIT: {
    player: PlayerId;
    hash: string;
  };
  DRAFT_REVEAL: {
    player: PlayerId;
    unitIds: string[];
    nonce?: string;
  };
  DEPLOY_BATCH: {
    player: PlayerId;
    placements: DeployPlacement[];
    confirm: boolean;
  };
  ACTION_PACKET: {
    packetHex: string;
    action: Action;
    expectedStateHash?: string;
  };
  STATE_RESYNC_REQUEST: {
    player: PlayerId;
    reason: string;
    lastKnownSeq: number;
    localStateHash?: string;
  };
  STATE_RESYNC_SNAPSHOT: {
    matchId: string;
    stateHash: string;
    actionSeq: number;
    state: GameState;
  };
  REMATCH_OFFER: {
    player: PlayerId;
    accepted?: boolean;
    declined?: boolean;
    nextMatchSeed?: number;
  };
  PING: {
    pingId: number;
    sentAt: number;
  };
  PONG: {
    pingId: number;
    echoSentAt: number;
    receivedAt: number;
  };
  CHAT_EMOTE: {
    player: PlayerId;
    emote: string;
  };
  BYE: {
    player?: PlayerId;
    reason: string;
  };
}

export type WireMessageType = keyof WirePayloadMap;

export type WireEnvelope<T extends WireMessageType = WireMessageType> = {
  v: typeof WIRE_VERSION;
  type: T;
  roomCode: string;
  sender: PeerRole;
  seq: number;
  ts: number;
  payload: WirePayloadMap[T];
};

export interface StateMismatchInfo {
  seq: number;
  packetHex: string;
  expectedStateHash: string;
  actualStateHash: string;
  actionType: Action['type'];
}

export interface RemotePeerInfo {
  player: PlayerId;
  version: string;
}

/**
 * Extended adapter surface implemented by PeerJSTransport, LocalHotseatTransport,
 * and future v1.1 WebSocket / Durable Object adapters. Strictly extends `NetTransport`.
 */
export interface RichNetTransport extends NetTransport {
  sendEnvelope<T extends WireMessageType>(type: T, payload: WirePayloadMap[T]): void;
  onEnvelope(cb: (env: WireEnvelope) => void): () => void;
  onStateMismatch(cb: (info: StateMismatchInfo) => void): () => void;
  verifyActionStateHash(
    packetHex: string,
    actualStateHash: string,
    expectedStateHash: string | undefined,
    seq: number
  ): boolean;
  requestResync(reason: string, lastKnownSeq: number, localStateHash?: string): void;
  sendResyncSnapshot(state: GameState, targetPlayer?: PlayerId): void;
  getRole(): PeerRole | null;
  getLocalPlayer(): PlayerId | null;
  setLocalPlayer(player: PlayerId): void;
  getLatencyMs(): number | null;
  getRemotePeerInfo(): RemotePeerInfo | null;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Prototype-Pollution & Size Guards
// ---------------------------------------------------------------------------

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isPlayerId(value: unknown): value is PlayerId {
  return value === 'p1' || value === 'p2';
}

function isPeerRole(value: unknown): value is PeerRole {
  return value === 'host' || value === 'guest';
}

function isNonEmptyString(value: unknown, maxLen = 128): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLen;
}

function isFiniteNonNegInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function containsDangerousKeysOrTooDeep(value: unknown, depth = 0): string | null {
  if (depth > NETPLAY_TIMINGS.MAX_JSON_DEPTH) {
    return `Payload exceeds max nesting depth (${NETPLAY_TIMINGS.MAX_JSON_DEPTH})`;
  }
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = containsDangerousKeysOrTooDeep(value[i], depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (!isPlainRecord(value)) {
    return 'Payload contains non-plain object prototype';
  }
  const keys = Object.getOwnPropertyNames(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key)) {
      return `Forbidden key "${key}" rejected`;
    }
    const err = containsDangerousKeysOrTooDeep(value[key], depth + 1);
    if (err) return err;
  }
  return null;
}

/**
 * Parses untrusted JSON safely while blocking oversized inputs, excessive nesting,
 * and prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function safeJsonParse(raw: string): ValidationResult<unknown> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Expected JSON string input' };
  }
  const byteLen = utf8ByteLength(raw);
  if (byteLen > NETPLAY_TIMINGS.MAX_ENVELOPE_BYTES) {
    return {
      ok: false,
      error: `Wire payload exceeds ${NETPLAY_TIMINGS.MAX_ENVELOPE_BYTES} bytes (got ${byteLen})`,
    };
  }

  let forbiddenKeyHit: string | null = null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw, (key, value: unknown) => {
      if (key && FORBIDDEN_KEYS.has(key)) {
        forbiddenKeyHit = key;
        return undefined;
      }
      return value;
    });
  } catch (err) {
    return {
      ok: false,
      error: `Malformed JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (forbiddenKeyHit) {
    return { ok: false, error: `Forbidden key "${forbiddenKeyHit}" rejected` };
  }

  const safetyErr = containsDangerousKeysOrTooDeep(parsed);
  if (safetyErr) {
    return { ok: false, error: safetyErr };
  }

  return { ok: true, value: parsed };
}

// ---------------------------------------------------------------------------
// Schema Validation
// ---------------------------------------------------------------------------

function isActionType(value: unknown): value is Action['type'] {
  return typeof value === 'string' && Object.hasOwn(ACTION_TYPE_CODES, value);
}

function validateActionShape(value: unknown): value is Action {
  if (!isPlainRecord(value) || !isActionType(value.type)) {
    return false;
  }
  switch (value.type) {
    case 'PICK_GODDESS':
      return isPlayerId(value.player) && isNonEmptyString(value.goddessId, 64);
    case 'SUBMIT_DRAFT':
      return (
        isPlayerId(value.player) &&
        Array.isArray(value.unitIds) &&
        value.unitIds.length <= 32 &&
        value.unitIds.every((id) => isNonEmptyString(id, 64))
      );
    case 'PLACE_UNIT':
      return (
        isPlayerId(value.player) &&
        isNonEmptyString(value.unitId, 64) &&
        isFiniteNonNegInt(value.x) &&
        isFiniteNonNegInt(value.y)
      );
    case 'CONFIRM_DEPLOY':
    case 'FORFEIT':
      return isPlayerId(value.player);
    case 'MOVE':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        isNonEmptyString(value.unitId, 64) &&
        isFiniteNonNegInt(value.toX) &&
        isFiniteNonNegInt(value.toY)
      );
    case 'ATTACK':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        isNonEmptyString(value.attackerId, 64) &&
        isNonEmptyString(value.targetId, 64)
      );
    case 'DEMOLISH_HIGH_GROUND':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        isNonEmptyString(value.attackerId, 64) &&
        isFiniteNonNegInt(value.targetX) &&
        isFiniteNonNegInt(value.targetY)
      );
    case 'USE_SKILL':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        isNonEmptyString(value.actorId, 64) &&
        isNonEmptyString(value.skillId, 64) &&
        (value.targetUnitId === undefined || isNonEmptyString(value.targetUnitId, 64)) &&
        (value.secondaryUnitId === undefined || isNonEmptyString(value.secondaryUnitId, 64)) &&
        (value.targetUnitIds === undefined ||
          (Array.isArray(value.targetUnitIds) &&
            value.targetUnitIds.length <= 16 &&
            value.targetUnitIds.every((id) => isNonEmptyString(id, 64)))) &&
        (value.targetFlank === undefined ||
          value.targetFlank === 0 ||
          value.targetFlank === 1 ||
          value.targetFlank === 2) &&
        (value.targetPos === undefined ||
          (isPlainRecord(value.targetPos) &&
            isFiniteNonNegInt(value.targetPos.x) &&
            isFiniteNonNegInt(value.targetPos.y)))
      );
    case 'ACTIVATE_HYPERSCALE':
    case 'UNDO_MOVE':
    case 'END_TURN':
      return value.player === undefined || isPlayerId(value.player);
    case 'SUNSET_UNIT':
    case 'REVEAL_TWODRIVE_UNIT':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        isNonEmptyString(value.unitId, 64)
      );
    case 'RESOLVE_PROPILOT':
      return (
        (value.player === undefined || isPlayerId(value.player)) &&
        Array.isArray(value.payUnitIds) &&
        value.payUnitIds.length <= 32 &&
        value.payUnitIds.every((id) => isNonEmptyString(id, 64))
      );
  }
}

function validatePayload(type: WireMessageType, payload: unknown): string | null {
  if (!isPlainRecord(payload)) {
    return `Payload for ${type} must be a plain object`;
  }

  switch (type) {
    case 'HELLO':
      if (!isPlayerId(payload.player) || !isNonEmptyString(payload.version, 32)) {
        return 'Invalid HELLO payload';
      }
      return null;

    case 'MATCH_CONFIG': {
      if (
        !isPlainRecord(payload.rules) ||
        typeof payload.matchSeed !== 'number' ||
        !Number.isFinite(payload.matchSeed) ||
        !isPlayerId(payload.hostPlayer) ||
        !isNonEmptyString(payload.version, 32)
      ) {
        return 'Invalid MATCH_CONFIG payload';
      }
      const r = payload.rules;
      if (
        !isNonEmptyString(r.tier, 32) ||
        !isNonEmptyString(r.mapId, 64) ||
        typeof r.enableV11Terrain !== 'boolean' ||
        typeof r.enableVixHazards !== 'boolean' ||
        typeof r.fogOfWarActive !== 'boolean' ||
        typeof r.neutralMarketMode !== 'boolean'
      ) {
        return 'Invalid MATCH_CONFIG rules';
      }
      return null;
    }

    case 'PICK_COMMIT':
    case 'DRAFT_COMMIT':
      if (
        !isPlayerId(payload.player) ||
        typeof payload.hash !== 'string' ||
        !isValidCommitHash(payload.hash)
      ) {
        return `Invalid ${type} payload`;
      }
      return null;

    case 'PICK_REVEAL':
      if (
        !isPlayerId(payload.player) ||
        !isNonEmptyString(payload.goddessId, 64) ||
        !isNonEmptyString(payload.nonce, 128)
      ) {
        return 'Invalid PICK_REVEAL payload';
      }
      return null;

    case 'DRAFT_REVEAL':
      if (
        !isPlayerId(payload.player) ||
        !Array.isArray(payload.unitIds) ||
        payload.unitIds.length > 32 ||
        !payload.unitIds.every((id) => isNonEmptyString(id, 64)) ||
        (payload.nonce !== undefined && !isNonEmptyString(payload.nonce, 128))
      ) {
        return 'Invalid DRAFT_REVEAL payload';
      }
      return null;

    case 'DEPLOY_BATCH':
      if (
        !isPlayerId(payload.player) ||
        typeof payload.confirm !== 'boolean' ||
        !Array.isArray(payload.placements) ||
        payload.placements.length > 32 ||
        !payload.placements.every(
          (p) =>
            isPlainRecord(p) &&
            isNonEmptyString(p.unitId, 64) &&
            isFiniteNonNegInt(p.x) &&
            isFiniteNonNegInt(p.y)
        )
      ) {
        return 'Invalid DEPLOY_BATCH payload';
      }
      return null;

    case 'ACTION_PACKET': {
      if (
        typeof payload.packetHex !== 'string' ||
        !PACKET_HEX_REGEX.test(payload.packetHex)
      ) {
        return 'Invalid ACTION_PACKET packetHex (expected 24 hex chars for 12B packet)';
      }
      if (!validateActionShape(payload.action)) {
        return 'Invalid ACTION_PACKET action object';
      }
      try {
        const decoded = decodeActionPacket(hexToPacket(payload.packetHex));
        if (decoded.actionType !== payload.action.type) {
          return `ACTION_PACKET header mismatch (${decoded.actionType} vs ${payload.action.type})`;
        }
      } catch (err) {
        return `ACTION_PACKET decode failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (
        payload.expectedStateHash !== undefined &&
        (typeof payload.expectedStateHash !== 'string' ||
          !STATE_HASH_HEX_REGEX.test(payload.expectedStateHash))
      ) {
        return 'Invalid ACTION_PACKET expectedStateHash';
      }
      return null;
    }

    case 'STATE_RESYNC_REQUEST':
      if (
        !isPlayerId(payload.player) ||
        !isNonEmptyString(payload.reason, 128) ||
        !isFiniteNonNegInt(payload.lastKnownSeq) ||
        (payload.localStateHash !== undefined &&
          (typeof payload.localStateHash !== 'string' ||
            !STATE_HASH_HEX_REGEX.test(payload.localStateHash)))
      ) {
        return 'Invalid STATE_RESYNC_REQUEST payload';
      }
      return null;

    case 'STATE_RESYNC_SNAPSHOT': {
      if (
        !isNonEmptyString(payload.matchId, 128) ||
        typeof payload.stateHash !== 'string' ||
        !STATE_HASH_HEX_REGEX.test(payload.stateHash) ||
        !isFiniteNonNegInt(payload.actionSeq) ||
        !isPlainRecord(payload.state)
      ) {
        return 'Invalid STATE_RESYNC_SNAPSHOT payload';
      }
      const s = payload.state;
      if (
        !isNonEmptyString(s.matchId, 128) ||
        !isNonEmptyString(s.phase, 32) ||
        !isPlainRecord(s.units) ||
        !isPlainRecord(s.players) ||
        !Array.isArray(s.tiles)
      ) {
        return 'Invalid STATE_RESYNC_SNAPSHOT state structure';
      }
      return null;
    }

    case 'REMATCH_OFFER':
      if (
        !isPlayerId(payload.player) ||
        (payload.accepted !== undefined && typeof payload.accepted !== 'boolean') ||
        (payload.declined !== undefined && typeof payload.declined !== 'boolean') ||
        (payload.nextMatchSeed !== undefined &&
          (typeof payload.nextMatchSeed !== 'number' ||
            !Number.isFinite(payload.nextMatchSeed)))
      ) {
        return 'Invalid REMATCH_OFFER payload';
      }
      return null;

    case 'PING':
      if (
        !isFiniteNonNegInt(payload.pingId) ||
        typeof payload.sentAt !== 'number' ||
        !Number.isFinite(payload.sentAt)
      ) {
        return 'Invalid PING payload';
      }
      return null;

    case 'PONG':
      if (
        !isFiniteNonNegInt(payload.pingId) ||
        typeof payload.echoSentAt !== 'number' ||
        !Number.isFinite(payload.echoSentAt) ||
        typeof payload.receivedAt !== 'number' ||
        !Number.isFinite(payload.receivedAt)
      ) {
        return 'Invalid PONG payload';
      }
      return null;

    case 'CHAT_EMOTE':
      if (
        !isPlayerId(payload.player) ||
        !isNonEmptyString(payload.emote, NETPLAY_TIMINGS.MAX_EMOTE_LENGTH)
      ) {
        return 'Invalid CHAT_EMOTE payload';
      }
      return null;

    case 'BYE':
      if (
        (payload.player !== undefined && !isPlayerId(payload.player)) ||
        !isNonEmptyString(payload.reason, 128)
      ) {
        return 'Invalid BYE payload';
      }
      return null;
  }
}

const KNOWN_WIRE_TYPES = new Set<string>([
  'HELLO',
  'MATCH_CONFIG',
  'PICK_COMMIT',
  'PICK_REVEAL',
  'DRAFT_COMMIT',
  'DRAFT_REVEAL',
  'DEPLOY_BATCH',
  'ACTION_PACKET',
  'STATE_RESYNC_REQUEST',
  'STATE_RESYNC_SNAPSHOT',
  'REMATCH_OFFER',
  'PING',
  'PONG',
  'CHAT_EMOTE',
  'BYE',
]);

export function validateWireEnvelope(input: unknown): ValidationResult<WireEnvelope> {
  const safetyErr = containsDangerousKeysOrTooDeep(input);
  if (safetyErr) {
    return { ok: false, error: safetyErr };
  }
  if (!isPlainRecord(input)) {
    return { ok: false, error: 'Envelope must be a plain object' };
  }
  if (input.v !== WIRE_VERSION) {
    return { ok: false, error: `Unsupported wire version: ${String(input.v)}` };
  }
  if (typeof input.type !== 'string' || !KNOWN_WIRE_TYPES.has(input.type)) {
    return { ok: false, error: `Unknown wire message type: ${String(input.type)}` };
  }
  const type = input.type as WireMessageType;

  if (
    typeof input.roomCode !== 'string' ||
    !(isValidRoomCode(input.roomCode) || (type === 'BYE' && input.roomCode === ''))
  ) {
    return { ok: false, error: `Invalid roomCode in envelope: ${String(input.roomCode)}` };
  }
  if (!isPeerRole(input.sender)) {
    return { ok: false, error: `Invalid sender role: ${String(input.sender)}` };
  }
  if (!isFiniteNonNegInt(input.seq)) {
    return { ok: false, error: 'Envelope seq must be a non-negative integer' };
  }
  if (typeof input.ts !== 'number' || !Number.isFinite(input.ts) || input.ts < 0) {
    return { ok: false, error: 'Envelope ts must be a non-negative finite number' };
  }

  const payloadErr = validatePayload(type, input.payload);
  if (payloadErr) {
    return { ok: false, error: payloadErr };
  }

  return { ok: true, value: input as WireEnvelope };
}

export function parseWireEnvelope(raw: string | unknown): ValidationResult<WireEnvelope> {
  if (typeof raw === 'string') {
    const parsed = safeJsonParse(raw);
    if (!parsed.ok) return parsed;
    return validateWireEnvelope(parsed.value);
  }
  return validateWireEnvelope(raw);
}

export function serializeWireEnvelope(envelope: WireEnvelope): string {
  const checked = validateWireEnvelope(envelope);
  if (!checked.ok) {
    throw new Error(`Cannot serialize invalid wire envelope: ${checked.error}`);
  }
  const json = JSON.stringify(checked.value);
  const byteLen = utf8ByteLength(json);
  if (byteLen > NETPLAY_TIMINGS.MAX_ENVELOPE_BYTES) {
    throw new Error(
      `Serialized envelope exceeds ${NETPLAY_TIMINGS.MAX_ENVELOPE_BYTES} bytes (got ${byteLen})`
    );
  }
  return json;
}

// ---------------------------------------------------------------------------
// Envelope Builders & `NetMessage` Bridge Conversions
// ---------------------------------------------------------------------------

export interface EnvelopeContext {
  roomCode: string;
  sender: PeerRole;
  seq: number;
  ts?: number;
}

export function createWireEnvelope<T extends WireMessageType>(
  ctx: EnvelopeContext,
  type: T,
  payload: WirePayloadMap[T]
): WireEnvelope<T> {
  return {
    v: WIRE_VERSION,
    type,
    roomCode: ctx.roomCode,
    sender: ctx.sender,
    seq: ctx.seq,
    ts: ctx.ts ?? Date.now(),
    payload,
  };
}

export function buildActionPacketPayload(
  action: Action,
  options?: {
    player?: PlayerId;
    seed?: number;
    packetHex?: string;
    expectedStateHash?: string;
  }
): WirePayloadMap['ACTION_PACKET'] {
  const packetHex =
    options?.packetHex ??
    packetToHex(
      encodeActionPacket(action, {
        player: options?.player,
        seed: options?.seed,
      })
    );
  return {
    packetHex: packetHex.toLowerCase(),
    action,
    ...(options?.expectedStateHash
      ? { expectedStateHash: options.expectedStateHash.toLowerCase() }
      : {}),
  };
}

export function netMessageToWireEnvelope(
  msg: NetMessage,
  ctx: EnvelopeContext,
  defaultHostPlayer: PlayerId = 'p1'
): WireEnvelope {
  switch (msg.type) {
    case 'HELLO':
      return createWireEnvelope(ctx, 'HELLO', {
        player: msg.player,
        version: msg.version,
      });
    case 'MATCH_SETUP':
      return createWireEnvelope(ctx, 'MATCH_CONFIG', {
        rules: msg.rules,
        matchSeed: msg.matchSeed,
        hostPlayer: defaultHostPlayer,
        version: NETPLAY_PROTOCOL_VERSION,
      });
    case 'BLIND_PICK_COMMIT':
      return createWireEnvelope(ctx, 'PICK_COMMIT', {
        player: msg.player,
        hash: msg.hash,
      });
    case 'BLIND_PICK_REVEAL':
      return createWireEnvelope(ctx, 'PICK_REVEAL', {
        player: msg.player,
        goddessId: msg.goddessId,
        nonce: msg.salt,
      });
    case 'DRAFT_SUBMIT':
      return createWireEnvelope(ctx, 'DRAFT_REVEAL', {
        player: msg.player,
        unitIds: msg.unitIds,
      });
    case 'ACTION':
      return createWireEnvelope(
        ctx,
        'ACTION_PACKET',
        buildActionPacketPayload(msg.action, {
          packetHex: msg.packetHex,
          expectedStateHash: msg.stateHashAfter,
        })
      );
    case 'REMATCH_REQUEST':
      return createWireEnvelope(ctx, 'REMATCH_OFFER', {
        player: msg.player,
      });
    case 'CHAT_PING':
      return createWireEnvelope(ctx, 'CHAT_EMOTE', {
        player: msg.player,
        emote: msg.emote.slice(0, NETPLAY_TIMINGS.MAX_EMOTE_LENGTH),
      });
  }
}

export function wireEnvelopeToNetMessage(env: WireEnvelope): NetMessage | null {
  switch (env.type) {
    case 'HELLO': {
      const p = env.payload as WirePayloadMap['HELLO'];
      return {
        type: 'HELLO',
        roomCode: env.roomCode,
        player: p.player,
        version: p.version,
      };
    }
    case 'MATCH_CONFIG': {
      const p = env.payload as WirePayloadMap['MATCH_CONFIG'];
      return {
        type: 'MATCH_SETUP',
        rules: p.rules,
        matchSeed: p.matchSeed,
      };
    }
    case 'PICK_COMMIT': {
      const p = env.payload as WirePayloadMap['PICK_COMMIT'];
      return {
        type: 'BLIND_PICK_COMMIT',
        player: p.player,
        hash: p.hash,
      };
    }
    case 'PICK_REVEAL': {
      const p = env.payload as WirePayloadMap['PICK_REVEAL'];
      return {
        type: 'BLIND_PICK_REVEAL',
        player: p.player,
        goddessId: p.goddessId,
        salt: p.nonce,
      };
    }
    case 'DRAFT_REVEAL': {
      const p = env.payload as WirePayloadMap['DRAFT_REVEAL'];
      return {
        type: 'DRAFT_SUBMIT',
        player: p.player,
        unitIds: p.unitIds,
      };
    }
    case 'ACTION_PACKET': {
      const p = env.payload as WirePayloadMap['ACTION_PACKET'];
      return {
        type: 'ACTION',
        action: p.action,
        packetHex: p.packetHex,
        stateHashAfter: p.expectedStateHash,
      };
    }
    case 'REMATCH_OFFER': {
      const p = env.payload as WirePayloadMap['REMATCH_OFFER'];
      return {
        type: 'REMATCH_REQUEST',
        player: p.player,
      };
    }
    case 'CHAT_EMOTE': {
      const p = env.payload as WirePayloadMap['CHAT_EMOTE'];
      return {
        type: 'CHAT_PING',
        player: p.player,
        emote: p.emote,
      };
    }
    case 'DRAFT_COMMIT':
    case 'DEPLOY_BATCH':
    case 'STATE_RESYNC_REQUEST':
    case 'STATE_RESYNC_SNAPSHOT':
    case 'PING':
    case 'PONG':
    case 'BYE':
      return null;
  }
}
