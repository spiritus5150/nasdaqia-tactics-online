/**
 * Nasdaqia Tactics Online v1 — Local Hotseat In-Memory Transport
 *
 * Implements the exact same `RichNetTransport` / `NetTransport` contract as PeerJS
 * for local 2-player pass-and-play matches and deterministic end-to-end tests.
 * Every payload is serialized, size-checked, and schema-validated identically to WebRTC,
 * and `onTurnHandoff(nextPlayer)` drives the pass-and-play privacy curtain.
 */

import { decodeActionPacket, hexToPacket } from '../core/packets';
import { getVisibleState } from '../core/fow';
import type { Action, GameState, PlayerId } from '../core/types';
import { generateRoomCode, isValidRoomCode } from './RoomLobby';
import type { PeerRole } from './RoomLobby';
import {
  NETPLAY_PROTOCOL_VERSION,
  createWireEnvelope,
  netMessageToWireEnvelope,
  parseWireEnvelope,
  serializeWireEnvelope,
  wireEnvelopeToNetMessage,
} from './TransportAdapter';
import type {
  NetMessage,
  RemotePeerInfo,
  RichNetTransport,
  StateMismatchInfo,
  TransportStatus,
  WireEnvelope,
  WireMessageType,
  WirePayloadMap,
} from './TransportAdapter';

export type HotseatDeliveryMode = 'sync' | 'async';

interface BrokerRoom {
  host: LocalHotseatTransport | null;
  guest: LocalHotseatTransport | null;
}

export class LocalHotseatBroker {
  private readonly rooms = new Map<string, BrokerRoom>();

  registerHost(roomCode: string, transport: LocalHotseatTransport): void {
    const room = this.rooms.get(roomCode) ?? { host: null, guest: null };
    room.host = transport;
    this.rooms.set(roomCode, room);
  }

  registerGuest(roomCode: string, transport: LocalHotseatTransport): LocalHotseatTransport {
    const room = this.rooms.get(roomCode);
    if (!room || !room.host) {
      throw new Error(`Hotseat room ${roomCode} not found`);
    }
    room.guest = transport;
    return room.host;
  }

  getPeer(roomCode: string, role: PeerRole): LocalHotseatTransport | null {
    const room = this.rooms.get(roomCode);
    if (!room) return null;
    return role === 'host' ? room.guest : room.host;
  }

  remove(roomCode: string, role: PeerRole): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    if (role === 'host') room.host = null;
    else room.guest = null;
    if (!room.host && !room.guest) {
      this.rooms.delete(roomCode);
    }
  }
}

const DEFAULT_HOTSEAT_BROKER = new LocalHotseatBroker();

export interface LocalHotseatTransportOptions {
  broker?: LocalHotseatBroker;
  deliveryMode?: HotseatDeliveryMode;
  protocolVersion?: string;
  onTurnHandoff?: (nextPlayer: PlayerId) => void;
}

export class LocalHotseatTransport implements RichNetTransport {
  private readonly broker: LocalHotseatBroker;
  private readonly deliveryMode: HotseatDeliveryMode;
  private readonly protocolVersion: string;

  private roomCode: string | null = null;
  private role: PeerRole | null = null;
  private localPlayer: PlayerId | null = null;
  private status: TransportStatus = 'idle';
  private statusDetail = 'Local hotseat transport ready.';
  private seqCounter = 0;
  private remotePeerInfo: RemotePeerInfo | null = null;
  private lastKnownPlayer: PlayerId = 'p1';

  private readonly messageListeners = new Set<(msg: NetMessage) => void>();
  private readonly envelopeListeners = new Set<(env: WireEnvelope) => void>();
  private readonly statusListeners = new Set<
    (status: TransportStatus, detail?: string) => void
  >();
  private readonly mismatchListeners = new Set<(info: StateMismatchInfo) => void>();
  private readonly turnHandoffListeners = new Set<(nextPlayer: PlayerId) => void>();

  constructor(options: LocalHotseatTransportOptions = {}) {
    this.broker = options.broker ?? DEFAULT_HOTSEAT_BROKER;
    this.deliveryMode = options.deliveryMode ?? 'sync';
    this.protocolVersion = options.protocolVersion ?? NETPLAY_PROTOCOL_VERSION;
    if (options.onTurnHandoff) {
      this.turnHandoffListeners.add(options.onTurnHandoff);
    }
  }

  private setStatus(status: TransportStatus, detail?: string): void {
    this.status = status;
    if (detail !== undefined) this.statusDetail = detail;
    for (const cb of this.statusListeners) {
      cb(status, detail);
    }
  }

  private emitTurnHandoff(nextPlayer: PlayerId): void {
    this.lastKnownPlayer = nextPlayer;
    for (const cb of this.turnHandoffListeners) {
      cb(nextPlayer);
    }
  }

  private maybeTriggerTurnHandoff(env: WireEnvelope): void {
    if (env.type !== 'ACTION_PACKET') return;
    const p = env.payload as WirePayloadMap['ACTION_PACKET'];
    if (p.action.type === 'END_TURN') {
      const actingPlayer = p.action.player ?? this.lastKnownPlayer;
      const nextPlayer: PlayerId = actingPlayer === 'p1' ? 'p2' : 'p1';
      this.emitTurnHandoff(nextPlayer);
    }
  }

  private deliverJson(serialized: string): void {
    if (!this.roomCode || !this.role) return;
    const peer = this.broker.getPeer(this.roomCode, this.role);
    if (!peer) return;

    const invoke = () => {
      peer.receiveRaw(serialized);
    };

    if (this.deliveryMode === 'async') {
      queueMicrotask(invoke);
    } else {
      invoke();
    }
  }

  receiveRaw(serialized: string): void {
    const parsed = parseWireEnvelope(serialized);
    if (!parsed.ok) return;
    const env = parsed.value;

    if (env.type === 'HELLO') {
      const p = env.payload as WirePayloadMap['HELLO'];
      this.remotePeerInfo = { player: p.player, version: p.version };
    }

    if (env.type === 'PING') {
      const p = env.payload as WirePayloadMap['PING'];
      this.sendEnvelope('PONG', {
        pingId: p.pingId,
        echoSentAt: p.sentAt,
        receivedAt: Date.now(),
      });
      return;
    }

    if (env.type === 'BYE') {
      const p = env.payload as WirePayloadMap['BYE'];
      this.setStatus('disconnected', p.reason || 'Local peer left room.');
      return;
    }

    if (env.type === 'ACTION_PACKET') {
      const p = env.payload as WirePayloadMap['ACTION_PACKET'];
      try {
        decodeActionPacket(hexToPacket(p.packetHex));
      } catch {
        return;
      }
      this.maybeTriggerTurnHandoff(env);
    }

    for (const cb of this.envelopeListeners) {
      cb(env);
    }

    const legacy = wireEnvelopeToNetMessage(env);
    if (legacy) {
      for (const cb of this.messageListeners) {
        cb(legacy);
      }
    }
  }

  private resolveLocalPlayer(): PlayerId {
    return this.localPlayer ?? (this.role === 'host' ? 'p1' : 'p2');
  }

  async createRoom(preferredCode?: string): Promise<string> {
    this.disconnect();
    const candidate = preferredCode ? preferredCode.trim().toUpperCase() : generateRoomCode();
    if (!isValidRoomCode(candidate)) {
      throw new Error(`Invalid room code "${preferredCode}"`);
    }
    this.roomCode = candidate;
    this.role = 'host';
    this.localPlayer = 'p1';
    this.lastKnownPlayer = 'p1';
    this.broker.registerHost(candidate, this);
    this.setStatus('waiting_peer', `Hotseat room ${candidate} ready for Player 2.`);
    return candidate;
  }

  async joinRoom(roomCode: string): Promise<void> {
    const normalized = roomCode.trim().toUpperCase();
    if (!isValidRoomCode(normalized)) {
      const err = new Error(`Invalid room code "${roomCode}"`);
      this.setStatus('error', err.message);
      throw err;
    }
    this.disconnect();
    this.roomCode = normalized;
    this.role = 'guest';
    this.localPlayer = 'p2';
    this.lastKnownPlayer = 'p1';
    const host = this.broker.registerGuest(normalized, this);

    this.setStatus('connected', `Hotseat paired in room ${normalized}.`);
    host.setStatus('connected', `Hotseat paired in room ${normalized}.`);

    this.sendEnvelope('HELLO', { player: this.resolveLocalPlayer(), version: this.protocolVersion });
    host.sendEnvelope('HELLO', { player: host.resolveLocalPlayer(), version: host.protocolVersion });
  }

  send(msg: NetMessage): void {
    if (!this.role || !this.roomCode) return;
    const env = netMessageToWireEnvelope(
      msg,
      {
        roomCode: this.roomCode,
        sender: this.role,
        seq: ++this.seqCounter,
      },
      this.resolveLocalPlayer()
    );
    const json = serializeWireEnvelope(env);
    this.deliverJson(json);
  }

  sendEnvelope<T extends WireMessageType>(type: T, payload: WirePayloadMap[T]): void {
    if (!this.role || !this.roomCode) return;
    const env = createWireEnvelope(
      {
        roomCode: this.roomCode,
        sender: this.role,
        seq: ++this.seqCounter,
      },
      type,
      payload
    );
    const json = serializeWireEnvelope(env);
    this.deliverJson(json);
  }

  onMessage(cb: (msg: NetMessage) => void): () => void {
    this.messageListeners.add(cb);
    return () => {
      this.messageListeners.delete(cb);
    };
  }

  onEnvelope(cb: (env: WireEnvelope) => void): () => void {
    this.envelopeListeners.add(cb);
    return () => {
      this.envelopeListeners.delete(cb);
    };
  }

  onStatus(cb: (status: TransportStatus, detail?: string) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status, this.statusDetail);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  onStateMismatch(cb: (info: StateMismatchInfo) => void): () => void {
    this.mismatchListeners.add(cb);
    return () => {
      this.mismatchListeners.delete(cb);
    };
  }

  /**
   * Privacy-curtain hook fired automatically on `END_TURN` handoffs during pass-and-play.
   */
  onTurnHandoff(cb: (nextPlayer: PlayerId) => void): () => void {
    this.turnHandoffListeners.add(cb);
    return () => {
      this.turnHandoffListeners.delete(cb);
    };
  }

  triggerTurnHandoff(nextPlayer: PlayerId): void {
    this.emitTurnHandoff(nextPlayer);
  }

  verifyActionStateHash(
    packetHex: string,
    actualStateHash: string,
    expectedStateHash: string | undefined,
    seq: number
  ): boolean {
    if (!expectedStateHash) return true;
    const normActual = actualStateHash.trim().toLowerCase();
    const normExpected = expectedStateHash.trim().toLowerCase();
    if (normActual === normExpected) return true;

    let actionType: Action['type'] = 'END_TURN';
    try {
      actionType = decodeActionPacket(hexToPacket(packetHex)).actionType;
    } catch {
      // Report mismatch regardless of packet decode.
    }

    const info: StateMismatchInfo = {
      seq,
      packetHex: packetHex.toLowerCase(),
      expectedStateHash: normExpected,
      actualStateHash: normActual,
      actionType,
    };
    for (const cb of this.mismatchListeners) {
      cb(info);
    }
    return false;
  }

  requestResync(reason: string, lastKnownSeq: number, localStateHash?: string): void {
    const player: PlayerId = this.resolveLocalPlayer();
    this.sendEnvelope('STATE_RESYNC_REQUEST', {
      player,
      reason: reason.slice(0, 128),
      lastKnownSeq: Math.max(0, Math.floor(lastKnownSeq)),
      ...(localStateHash ? { localStateHash: localStateHash.toLowerCase() } : {}),
    });
  }

  sendResyncSnapshot(state: GameState, targetPlayer?: PlayerId): void {
    const snapshot = targetPlayer ? getVisibleState(state, targetPlayer) : state;
    this.sendEnvelope('STATE_RESYNC_SNAPSHOT', {
      matchId: state.matchId,
      stateHash: state.stateHash,
      actionSeq: state.actionSeq,
      state: snapshot,
    });
  }

  disconnect(): void {
    if (!this.roomCode && !this.role) return;
    const roomCode = this.roomCode;
    const role = this.role;
    const byePlayer = this.resolveLocalPlayer();

    if (roomCode && role) {
      const peer = this.broker.getPeer(roomCode, role);
      if (peer) {
        const bye = createWireEnvelope(
          {
            roomCode,
            sender: role,
            seq: ++this.seqCounter,
          },
          'BYE',
          {
            player: byePlayer,
            reason: 'Local hotseat session closed.',
          }
        );
        try {
          peer.receiveRaw(serializeWireEnvelope(bye));
        } catch {
          // Ignore error during teardown.
        }
      }
      this.broker.remove(roomCode, role);
    }

    this.roomCode = null;
    this.role = null;
    this.localPlayer = null;
    this.remotePeerInfo = null;
    this.setStatus('disconnected', 'Disconnected from local hotseat room.');
  }

  getRoomCode(): string | null {
    return this.roomCode;
  }

  getRole(): PeerRole | null {
    return this.role;
  }

  getLocalPlayer(): PlayerId | null {
    return this.localPlayer;
  }

  setLocalPlayer(player: PlayerId): void {
    this.localPlayer = player;
  }

  getLatencyMs(): number | null {
    return this.status === 'connected' ? 0 : null;
  }

  getRemotePeerInfo(): RemotePeerInfo | null {
    return this.remotePeerInfo;
  }
}

export interface LocalHotseatPairOptions {
  roomCode?: string;
  deliveryMode?: HotseatDeliveryMode;
  broker?: LocalHotseatBroker;
  onTurnHandoff?: (nextPlayer: PlayerId) => void;
}

export async function createLocalHotseatPair(options: LocalHotseatPairOptions = {}): Promise<{
  host: LocalHotseatTransport;
  guest: LocalHotseatTransport;
  roomCode: string;
  broker: LocalHotseatBroker;
}> {
  const broker = options.broker ?? new LocalHotseatBroker();
  const host = new LocalHotseatTransport({
    broker,
    deliveryMode: options.deliveryMode,
    onTurnHandoff: options.onTurnHandoff,
  });
  const guest = new LocalHotseatTransport({
    broker,
    deliveryMode: options.deliveryMode,
    onTurnHandoff: options.onTurnHandoff,
  });
  const roomCode = await host.createRoom(options.roomCode);
  await guest.joinRoom(roomCode);
  return { host, guest, roomCode, broker };
}
