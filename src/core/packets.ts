/**
 * Nasdaqia Tactics Online v1 — Canonical Binary Action Packets, State Hash & Replays
 *
 * Implements the locked 12-byte canonical packet layout from multiplayer_brainstorm.md §7:
 *   [ACTION_TYPE (1B) | UNIT_ID (1B) | ORIGIN_HEX (2B) | TARGET_HEX (2B) | PARAM (2B) | SEED (4B)]
 * (Fits strictly inside the 8–16 byte target for WebSocket & GBA/EWRAM cross-play.)
 *
 * Plus deterministic canonical-JSON FNV-1a 64-bit `computeStateHash(state)` and
 * replay serialization / deserialization.
 */

import type { Action, GameState, PlayerId, ReplayLog } from './types';

export const ACTION_PACKET_BYTES = 12;

export const ACTION_TYPE_CODES: Readonly<Record<Action['type'], number>> = {
  PICK_GODDESS: 0x01,
  SUBMIT_DRAFT: 0x02,
  PLACE_UNIT: 0x03,
  CONFIRM_DEPLOY: 0x04,
  MOVE: 0x05,
  ATTACK: 0x06,
  USE_SKILL: 0x07,
  ACTIVATE_HYPERSCALE: 0x08,
  SUNSET_UNIT: 0x09,
  RESOLVE_PROPILOT: 0x0a,
  REVEAL_TWODRIVE_UNIT: 0x0b,
  UNDO_MOVE: 0x0c,
  END_TURN: 0x0d,
  FORFEIT: 0x0e,
  DEMOLISH_HIGH_GROUND: 0x0f,
};

const CODE_TO_ACTION_TYPE: Readonly<Record<number, Action['type']>> = Object.fromEntries(
  Object.entries(ACTION_TYPE_CODES).map(([k, v]) => [v, k as Action['type']])
) as Record<number, Action['type']>;

export interface DecodedActionPacket {
  actionType: Action['type'];
  actionCode: number;
  /** Compact 1-byte player + unit slot encoding (bit 7 = player p2, bits 0..6 = slot hash) */
  player: PlayerId;
  unitSlot: number;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  param: number;
  seed: number;
}

/**
 * Deterministic 32-bit FNV-1a helper used for compact string ID hashing.
 */
export function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic 64-bit FNV-1a returned as a 16-char lowercase hex string.
 */
export function fnv1a64Hex(input: string): string {
  const FNV_OFFSET = 0xcbf29ce484222325n;
  const FNV_PRIME = 0x100000001b3n;
  const MASK_64 = 0xffffffffffffffffn;
  let hash = FNV_OFFSET;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash.toString(16).padStart(16, '0');
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (t === 'boolean' || t === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (const k of keys) {
      if (obj[k] === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${stableStringify(obj[k])}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

/**
 * Fast allocation-free dual-lane 32-bit FNV-1a accumulator returning 16-char hex.
 * Avoids JS BigInt overhead inside high-frequency reducer / soak loops.
 */
class FastHash64 {
  private h1 = 0x811c9dc5;
  private h2 = 0x9e3779b9;

  updateStr(s: string): void {
    let h1 = this.h1;
    let h2 = this.h2;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + ((i + 1) & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    this.h1 = h1;
    this.h2 = h2;
  }

  updateValue(value: unknown): void {
    if (value === null || value === undefined) {
      this.updateStr('null;');
      return;
    }
    const t = typeof value;
    if (t === 'number') {
      if (!Number.isFinite(value)) {
        this.updateStr('null;');
      } else {
        this.updateStr(Object.is(value, -0) ? '0;' : `${value};`);
      }
      return;
    }
    if (t === 'boolean') {
      this.updateStr(value ? 'T;' : 'F;');
      return;
    }
    if (t === 'string') {
      this.updateStr('"');
      this.updateStr(value as string);
      this.updateStr('";');
      return;
    }
    if (Array.isArray(value)) {
      this.updateStr('[');
      for (let i = 0; i < value.length; i++) {
        this.updateValue(value[i]);
      }
      this.updateStr(']');
      return;
    }
    if (t === 'object') {
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      this.updateStr('{');
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = obj[k];
        if (v === undefined) continue;
        this.updateStr(k);
        this.updateStr(':');
        this.updateValue(v);
      }
      this.updateStr('}');
    }
  }

  digestHex(): string {
    // Final avalanche mix on both 32-bit lanes
    let a = this.h1 >>> 0;
    let b = this.h2 >>> 0;
    a ^= b >>> 13;
    a = Math.imul(a, 0xc2b2ae35) >>> 0;
    b ^= a >>> 16;
    b = Math.imul(b, 0x27d4eb2f) >>> 0;
    return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
  }
}

function hashActiveEffect(h: FastHash64, e: GameState['globalEffects'][number]): void {
  h.updateStr(e.id);
  h.updateStr('|');
  h.updateStr(e.kind);
  h.updateStr('|');
  h.updateStr(e.sourcePlayer);
  h.updateStr('|');
  h.updateStr(e.targetScope);
  h.updateStr('|');
  h.updateStr(e.targetPlayer ?? '');
  h.updateStr('|');
  h.updateStr(e.targetFlank !== undefined ? String(e.targetFlank) : '');
  h.updateStr('|');
  h.updateStr(e.targetUnitId ?? '');
  h.updateStr('|');
  h.updateStr(`${e.remainingTurns}|${e.expiresAt}|${e.atkDelta ?? ''}|${e.atkPctDelta ?? ''}|${e.defDelta ?? ''}|${e.movDelta ?? ''}|${e.hitPctDelta ?? ''}|${e.critPctDelta ?? ''}|${e.hypeDiscount ?? ''};`);
  if (e.metadata) {
    h.updateValue(e.metadata);
  }
}

function hashPlayerState(h: FastHash64, p: GameState['players']['p1']): void {
  h.updateStr(
    `${p.id}|${p.faction ?? ''}|${p.goddessId ?? ''}|${p.hype}|${p.flankCp[0]},${p.flankCp[1]},${p.flankCp[2]}|${p.nextTurnBonusCp[0]},${p.nextTurnBonusCp[1]},${p.nextTurnBonusCp[2]}|${p.nextTurnSiphonedCp[0]},${p.nextTurnSiphonedCp[1]},${p.nextTurnSiphonedCp[2]}|${p.initialUnitCount}|${p.totalDamageDealt}|${p.kills}|${p.monopolyTurnsHeld}|${p.hypepassActiveTurns}|${p.hasActedThisTurn ? 1 : 0}|${p.webCrawlingHypeGainedThisTurn}|${p.volatilityRiftHypeGainedThisTurn ? 1 : 0}|${p.premiumMarginsPhase1Active ? 1 : 0}|`
  );
  if (p.proPilotPromptPending) {
    const pp = p.proPilotPromptPending;
    h.updateStr(`PP:${pp.sourceSkillId}:${pp.perUnitCost}:${pp.bulkBuyoutCost ?? ''}:${pp.siphonToOpponent ? 1 : 0}:${pp.unitInstanceIds.join(',')}|`);
  }
  h.updateStr(p.webCrawlingEnteredUnitIds.join(','));
  h.updateStr('|');
  h.updateStr(p.draftUnitIds.join(','));
  if (p.skillCooldowns) {
    const cdEntries = Object.entries(p.skillCooldowns)
      .filter(([, v]) => v > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (cdEntries.length > 0) {
      h.updateStr(`|CD:${cdEntries.map(([k, v]) => `${k}=${v}@${p.skillLastCastTurn?.[k] ?? ''}`).join(',')}`);
    }
  }
  h.updateStr(';');
}

function hashUnit(h: FastHash64, u: GameState['units'][string]): void {
  h.updateStr(
    `${u.instanceId}|${u.defId}|${u.owner}|${u.originalOwner}|${u.x},${u.y}|${u.hp}/${u.maxHp}|${u.atk},${u.def},${u.mov}|${u.hitBonusPct}|${u.isHyperscale ? 1 : 0}|${u.hyperscaleActivatedTurn ?? ''}|${u.hasActivatedThisTurn ? 1 : 0}${u.hasMovedThisTurn ? 1 : 0}${u.hasAttackedThisTurn ? 1 : 0}${u.canMoveThisTurn ? 1 : 0}${u.firstEngagementDamageReduced ? 1 : 0}${u.saviorTriggered ? 1 : 0}|${u.tilesMovedThisTurn}|${u.algorithmAtkStacks},${u.algorithmDefStacks}|${u.shadowbanned ? 1 : 0}|${u.shadowbanRemainingRounds}|${u.shadowbanReturnPos ? `${u.shadowbanReturnPos.x},${u.shadowbanReturnPos.y}` : ''}|${u.hijackedBy ?? ''}|${u.hiddenByTwoDrive ? 1 : 0}${u.revealedByPaidHype ? 1 : 0}${u.alive ? 1 : 0}|`
  );
  for (let i = 0; i < u.effects.length; i++) {
    hashActiveEffect(h, u.effects[i]);
  }
  h.updateStr(';');
}

/**
 * Computes the deterministic match `stateHash` over canonical field order.
 * Excludes `stateHash` itself (idempotent) and summarizes `events` in O(1)
 * so hashing stays fast during live PvP, replays, and 500-match soak runs.
 */
export function computeStateHash(state: GameState): string {
  const h = new FastHash64();
  const r = state.rules;
  h.updateStr(
    `${state.schemaVersion}|${state.matchId}|${state.matchSeed}|${state.rngState}|${state.rngSeq}|${state.actionSeq}|${state.phase}|${state.mapId}|${state.cols}x${state.rows}|${state.round}/${state.roundCap}|${state.closingBellStartRound}|${state.closingBellActive ? 1 : 0}|${state.activePlayer}|${state.turnNumber}|${state.monetizedFlank}|${state.monetizedFlankLastRotatedRound}|`
  );
  h.updateStr(
    `R:${r.tier}|${r.mapId}|${r.enableV11Terrain ? 1 : 0}${r.enableVixHazards ? 1 : 0}${r.fogOfWarActive ? 1 : 0}${r.neutralMarketMode ? 1 : 0}${r.isRanked ? 1 : 0}${r.allowUndoMove ? 1 : 0}|`
  );
  const lm = state.lockedMarketState;
  h.updateStr(
    `M:${lm.updated_at_iso}|${lm.market_date}|${lm.source}|${lm.market_session}|${lm.fog_of_war_active ? 1 : 0}|${lm.vix.close}|${lm.vix.regime}|${lm.tickers.appla.buff_tier},${lm.tickers.micro.buff_tier},${lm.tickers.alpha.buff_tier},${lm.tickers.metty.buff_tier},${lm.tickers.nivi.buff_tier}|`
  );

  hashPlayerState(h, state.players.p1);
  hashPlayerState(h, state.players.p2);

  const unitIds = Object.keys(state.units).sort();
  h.updateStr(`U:${unitIds.length};`);
  for (let i = 0; i < unitIds.length; i++) {
    hashUnit(h, state.units[unitIds[i]]);
  }

  h.updateStr(`XP:${state.exchangePoints.length};`);
  for (let i = 0; i < state.exchangePoints.length; i++) {
    const ep = state.exchangePoints[i];
    h.updateStr(
      `${ep.id}:${ep.owner ?? ''}:${ep.capturedAtTurn ?? ''}:${ep.lastHypeRoundByPlayer?.p1 ?? ''},${ep.lastHypeRoundByPlayer?.p2 ?? ''};`
    );
  }

  h.updateStr(`GE:${state.globalEffects.length};`);
  for (let i = 0; i < state.globalEffects.length; i++) {
    hashActiveEffect(h, state.globalEffects[i]);
  }

  if (state.pendingUndo) {
    const u = state.pendingUndo;
    h.updateStr(
      `UN:${u.unitInstanceId}:${u.prevX},${u.prevY}:${u.locked ? 1 : 0}:${u.lockReason ?? ''}:${u.prevFlankCp[0]},${u.prevFlankCp[1]},${u.prevFlankCp[2]}:${u.exchangeCaptureHypeGranted ?? 0};`
    );
  }

  if (state.winner) {
    h.updateStr(`W:${state.winner.winner}:${state.winner.reason};`);
  }

  // Hash effective tile grid in a single compact pass
  h.updateStr(`T:${state.tiles.length};`);
  for (let y = 0; y < state.tiles.length; y++) {
    const row = state.tiles[y];
    h.updateStr(row.join(','));
    h.updateStr(';');
  }

  // Hash High-Ground v2.1 building HP/damage states
  const hgMap = state.highGroundStructures;
  if (hgMap) {
    const hgKeys = Object.keys(hgMap).sort();
    h.updateStr(`HG:${hgKeys.length};`);
    for (let i = 0; i < hgKeys.length; i++) {
      const k = hgKeys[i];
      const s = hgMap[k];
      h.updateStr(`${k}:${s.structureHp}:${s.damageState};`);
    }
  }

  // Summarize events in O(1) to keep reducer strictly O(live state)
  const last = state.events.length > 0 ? state.events[state.events.length - 1] : null;
  h.updateStr(`E:${state.events.length};`);
  if (last) {
    h.updateStr(`${last.seq}:${last.turn}:${last.round}:${last.type}:${last.value ?? ''}`);
  }
  return h.digestHex();
}

export { stableStringify };

function hashIdToByte(id: string | undefined): number {
  if (!id) return 0;
  return fnv1a32(id) & 0x7f;
}

function hashIdToUint16(id: string | undefined): number {
  if (!id) return 0;
  return fnv1a32(id) & 0xffff;
}

function clampCoordByte(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 0xff;
  return Math.max(0, Math.min(254, Math.floor(n)));
}

/**
 * Encodes an action into the canonical 12-byte big-endian binary packet:
 *   byte 0:      ACTION_TYPE
 *   byte 1:      UNIT_ID (bit 7 = p2 flag, bits 0..6 = compact unit/action slot)
 *   bytes 2..3:  ORIGIN_HEX (originX, originY)
 *   bytes 4..5:  TARGET_HEX (targetX, targetY)
 *   bytes 6..7:  PARAM (flank, bulkBuyout, skillId hash, goddessId hash, etc.)
 *   bytes 8..11: SEED (current PRNG cursor state)
 */
export function encodeActionPacket(
  action: Action,
  options?: {
    player?: PlayerId;
    seed?: number;
    originX?: number;
    originY?: number;
    unitSlot?: number;
  }
): Uint8Array {
  const buf = new Uint8Array(ACTION_PACKET_BYTES);
  const view = new DataView(buf.buffer);

  const code = ACTION_TYPE_CODES[action.type];
  const player: PlayerId =
    ('player' in action && action.player ? action.player : options?.player) ?? 'p1';
  const playerBit = player === 'p2' ? 0x80 : 0x00;

  let unitSlot = options?.unitSlot ?? 0;
  let originX = options?.originX;
  let originY = options?.originY;
  let targetX: number | undefined;
  let targetY: number | undefined;
  let param = 0;

  switch (action.type) {
    case 'PICK_GODDESS':
      param = hashIdToUint16(action.goddessId);
      break;
    case 'SUBMIT_DRAFT':
      unitSlot = Math.min(127, action.unitIds.length);
      param = hashIdToUint16(action.unitIds.join(','));
      break;
    case 'PLACE_UNIT':
      unitSlot = hashIdToByte(action.unitId);
      targetX = action.x;
      targetY = action.y;
      break;
    case 'CONFIRM_DEPLOY':
      break;
    case 'MOVE':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.unitId);
      targetX = action.toX;
      targetY = action.toY;
      break;
    case 'ATTACK':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.attackerId);
      param = hashIdToUint16(action.targetId);
      break;
    case 'DEMOLISH_HIGH_GROUND':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.attackerId);
      targetX = action.targetX;
      targetY = action.targetY;
      break;
    case 'USE_SKILL':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.actorId);
      targetX = action.targetPos?.x;
      targetY = action.targetPos?.y;
      param =
        ((hashIdToUint16(action.skillId) & 0x3fff) << 2) |
        (action.targetFlank !== undefined ? action.targetFlank & 0x03 : 0x03);
      break;
    case 'ACTIVATE_HYPERSCALE':
      break;
    case 'SUNSET_UNIT':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.unitId);
      break;
    case 'RESOLVE_PROPILOT':
      param =
        ((action.bulkBuyout ? 1 : 0) << 15) |
        (action.payUnitIds.length & 0x7f) |
        ((hashIdToUint16(action.payUnitIds.join(',')) & 0xff) << 7);
      break;
    case 'REVEAL_TWODRIVE_UNIT':
      unitSlot = options?.unitSlot ?? hashIdToByte(action.unitId);
      break;
    case 'UNDO_MOVE':
      break;
    case 'END_TURN':
      break;
    case 'FORFEIT':
      break;
  }

  view.setUint8(0, code);
  view.setUint8(1, playerBit | (unitSlot & 0x7f));
  view.setUint8(2, clampCoordByte(originX));
  view.setUint8(3, clampCoordByte(originY));
  view.setUint8(4, clampCoordByte(targetX));
  view.setUint8(5, clampCoordByte(targetY));
  view.setUint16(6, param & 0xffff, false);
  view.setUint32(8, (options?.seed ?? 0) >>> 0, false);

  return buf;
}

export function decodeActionPacket(packet: Uint8Array): DecodedActionPacket {
  if (packet.byteLength !== ACTION_PACKET_BYTES) {
    throw new Error(
      `Invalid action packet length: expected ${ACTION_PACKET_BYTES}, got ${packet.byteLength}`
    );
  }
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const actionCode = view.getUint8(0);
  const actionType = CODE_TO_ACTION_TYPE[actionCode];
  if (!actionType) {
    throw new Error(`Unknown action packet type code: 0x${actionCode.toString(16)}`);
  }
  const unitByte = view.getUint8(1);
  return {
    actionType,
    actionCode,
    player: (unitByte & 0x80) !== 0 ? 'p2' : 'p1',
    unitSlot: unitByte & 0x7f,
    originX: view.getUint8(2),
    originY: view.getUint8(3),
    targetX: view.getUint8(4),
    targetY: view.getUint8(5),
    param: view.getUint16(6, false),
    seed: view.getUint32(8, false),
  };
}

export function packetToHex(packet: Uint8Array): string {
  let out = '';
  for (let i = 0; i < packet.length; i++) {
    out += packet[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToPacket(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length !== ACTION_PACKET_BYTES * 2) {
    throw new Error(
      `Invalid packet hex string: expected ${ACTION_PACKET_BYTES * 2} hex chars`
    );
  }
  const out = new Uint8Array(ACTION_PACKET_BYTES);
  for (let i = 0; i < ACTION_PACKET_BYTES; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function serializeReplay(replay: ReplayLog): string {
  return JSON.stringify(replay, null, 2);
}

export function deserializeReplay(json: string): ReplayLog {
  const parsed: unknown = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid replay JSON: expected object');
  }
  const obj = parsed as Record<string, unknown>;
  if (
    typeof obj.schemaVersion !== 'string' ||
    typeof obj.matchId !== 'string' ||
    typeof obj.matchSeed !== 'number' ||
    !Array.isArray(obj.actions) ||
    typeof obj.finalStateHash !== 'string' ||
    !obj.rules ||
    !obj.lockedMarketState
  ) {
    throw new Error('Invalid replay JSON: missing required ReplayLog fields');
  }
  return parsed as ReplayLog;
}
