/**
 * Nasdaqia Tactics Online v1 — PeerJS WebRTC DataChannel Transport Adapter
 *
 * Zero-server static GitHub Pages P2P transport using lazy-loaded `peerjs@^1.5`
 * so the `peer` bundle chunk is only fetched when players enter online P2P.
 *
 * Features:
 * - Public Google STUN servers for NAT traversal across home/mobile networks
 * - Deterministic peer namespace `nasdaqia-tactics-v1-<CODE>`
 * - Ordered, reliable DataChannel envelopes validated via `TransportAdapter`
 * - Host `unavailable-id` room collision retry & guest exponential backoff reconnect (3 attempts)
 * - PING/PONG heartbeat with RTT latency tracking & disconnect detection
 * - Action 12B packet decoding + `stateHash` mismatch notification hook
 * - FoW-safe `STATE_RESYNC_SNAPSHOT` helper using `getVisibleState`
 */

import { decodeActionPacket, hexToPacket } from '../core/packets';
import { getVisibleState } from '../core/fow';
import type { Action, GameState, PlayerId } from '../core/types';
import {
  NETPLAY_TIMINGS,
  buildPeerId,
  generateRoomCode,
  isValidRoomCode,
} from './RoomLobby';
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

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export interface DataConnectionLike {
  open?: boolean;
  peer?: string;
  send(data: unknown): void;
  close(): void;
  on(event: string, cb: (...args: unknown[]) => void): void;
}

export interface PeerLike {
  id: string;
  open?: boolean;
  destroyed?: boolean;
  disconnected?: boolean;
  connect(
    peerId: string,
    options?: { reliable?: boolean; serialization?: string }
  ): DataConnectionLike;
  on(event: string, cb: (...args: unknown[]) => void): void;
  reconnect?(): void;
  destroy(): void;
}

export interface PeerConfigOptions {
  host?: string;
  port?: number;
  path?: string;
  secure?: boolean;
  debug?: number;
  config: {
    iceServers: RTCIceServer[];
  };
}

export type PeerLikeFactory = (
  peerId: string | undefined,
  options: PeerConfigOptions
) => Promise<PeerLike>;

export interface PeerJSTransportOptions {
  iceServers?: RTCIceServer[];
  host?: string;
  port?: number;
  path?: string;
  secure?: boolean;
  debug?: number;
  protocolVersion?: string;
  pingIntervalMs?: number;
  pongTimeoutMs?: number;
  connectTimeoutMs?: number;
  reconnectMaxAttempts?: number;
  reconnectBaseDelayMs?: number;
  peerFactory?: PeerLikeFactory;
}

async function defaultPeerFactory(
  peerId: string | undefined,
  options: PeerConfigOptions
): Promise<PeerLike> {
  // Dynamic import keeps `peerjs` cleanly isolated in the lazy `peer` chunk.
  const mod = await import('peerjs');
  const PeerCtor = mod.Peer ?? mod.default;
  const instance = peerId ? new PeerCtor(peerId, options) : new PeerCtor(options);
  return instance as unknown as PeerLike;
}

function decodeRawIncoming(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(data));
  }
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    );
  }
  return null;
}

function extractErrorType(err: unknown): string {
  if (err && typeof err === 'object' && 'type' in err) {
    return String((err as { type?: unknown }).type ?? 'unknown');
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

export class PeerJSTransport implements RichNetTransport {
  private readonly options: Required<
    Pick<
      PeerJSTransportOptions,
      | 'iceServers'
      | 'protocolVersion'
      | 'pingIntervalMs'
      | 'pongTimeoutMs'
      | 'connectTimeoutMs'
      | 'reconnectMaxAttempts'
      | 'reconnectBaseDelayMs'
    >
  > &
    Omit<
      PeerJSTransportOptions,
      | 'iceServers'
      | 'protocolVersion'
      | 'pingIntervalMs'
      | 'pongTimeoutMs'
      | 'connectTimeoutMs'
      | 'reconnectMaxAttempts'
      | 'reconnectBaseDelayMs'
    >;

  private peer: PeerLike | null = null;
  private conn: DataConnectionLike | null = null;
  private roomCode: string | null = null;
  private role: PeerRole | null = null;
  private localPlayer: PlayerId | null = null;
  private status: TransportStatus = 'idle';
  private statusDetail = 'PeerJS WebRTC transport ready.';
  private seqCounter = 0;
  private pingCounter = 0;
  private latencyMs: number | null = null;
  private remotePeerInfo: RemotePeerInfo | null = null;
  private lastInboundAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private intentionallyClosed = false;
  private receivedBye = false;
  private readonly pendingQueue: string[] = [];

  private readonly messageListeners = new Set<(msg: NetMessage) => void>();
  private readonly envelopeListeners = new Set<(env: WireEnvelope) => void>();
  private readonly statusListeners = new Set<
    (status: TransportStatus, detail?: string) => void
  >();
  private readonly mismatchListeners = new Set<(info: StateMismatchInfo) => void>();

  constructor(options: PeerJSTransportOptions = {}) {
    this.options = {
      ...options,
      iceServers: options.iceServers ?? DEFAULT_ICE_SERVERS,
      protocolVersion: options.protocolVersion ?? NETPLAY_PROTOCOL_VERSION,
      pingIntervalMs: options.pingIntervalMs ?? NETPLAY_TIMINGS.PING_INTERVAL_MS,
      pongTimeoutMs: options.pongTimeoutMs ?? NETPLAY_TIMINGS.PONG_TIMEOUT_MS,
      connectTimeoutMs: options.connectTimeoutMs ?? NETPLAY_TIMINGS.CONNECT_TIMEOUT_MS,
      reconnectMaxAttempts:
        options.reconnectMaxAttempts ?? NETPLAY_TIMINGS.RECONNECT_MAX_ATTEMPTS,
      reconnectBaseDelayMs:
        options.reconnectBaseDelayMs ?? NETPLAY_TIMINGS.RECONNECT_BASE_DELAY_MS,
    };
  }

  private buildPeerOptions(): PeerConfigOptions {
    const opts: PeerConfigOptions = {
      config: { iceServers: this.options.iceServers },
    };
    if (this.options.host !== undefined) opts.host = this.options.host;
    if (this.options.port !== undefined) opts.port = this.options.port;
    if (this.options.path !== undefined) opts.path = this.options.path;
    if (this.options.secure !== undefined) opts.secure = this.options.secure;
    if (this.options.debug !== undefined) opts.debug = this.options.debug;
    return opts;
  }

  private setStatus(status: TransportStatus, detail?: string): void {
    this.status = status;
    if (detail !== undefined) this.statusDetail = detail;
    for (const cb of this.statusListeners) {
      cb(status, detail);
    }
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private cleanupPeerOnly(): void {
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // Best effort close
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Best effort destroy
      }
      this.peer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastInboundAt = Date.now();
    this.pingTimer = setInterval(() => {
      if (this.intentionallyClosed || !this.conn || !this.roomCode || !this.role) {
        return;
      }
      const now = Date.now();
      if (this.lastInboundAt > 0 && now - this.lastInboundAt > this.options.pongTimeoutMs) {
        this.handleConnectionLost('Heartbeat timeout (no PONG received).');
        return;
      }
      this.sendEnvelopeInternal('PING', {
        pingId: ++this.pingCounter,
        sentAt: now,
      });
    }, this.options.pingIntervalMs);
  }

  private sendRaw(serialized: string): void {
    if (this.conn && this.conn.open !== false) {
      try {
        this.conn.send(serialized);
      } catch {
        this.pendingQueue.push(serialized);
      }
      return;
    }
    if (this.pendingQueue.length < 64) {
      this.pendingQueue.push(serialized);
    }
  }

  private flushPendingQueue(): void {
    if (!this.conn || this.conn.open === false) return;
    while (this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift();
      if (next !== undefined) {
        try {
          this.conn.send(next);
        } catch {
          this.pendingQueue.unshift(next);
          break;
        }
      }
    }
  }

  private sendEnvelopeInternal<T extends WireMessageType>(
    type: T,
    payload: WirePayloadMap[T]
  ): void {
    if (!this.role) return;
    const code = this.roomCode ?? '';
    const env = createWireEnvelope(
      {
        roomCode: code,
        sender: this.role,
        seq: ++this.seqCounter,
      },
      type,
      payload
    );
    const json = serializeWireEnvelope(env);
    this.sendRaw(json);
  }

  private handleIncomingRaw(rawData: unknown): void {
    const text = decodeRawIncoming(rawData);
    if (!text) return;

    const parsed = parseWireEnvelope(text);
    if (!parsed.ok) {
      return;
    }
    const env = parsed.value;
    this.lastInboundAt = Date.now();

    if (env.type === 'PING') {
      const p = env.payload as WirePayloadMap['PING'];
      this.sendEnvelopeInternal('PONG', {
        pingId: p.pingId,
        echoSentAt: p.sentAt,
        receivedAt: this.lastInboundAt,
      });
      return;
    }

    if (env.type === 'PONG') {
      const p = env.payload as WirePayloadMap['PONG'];
      this.latencyMs = Math.max(0, this.lastInboundAt - p.echoSentAt);
      return;
    }

    if (env.type === 'HELLO') {
      const p = env.payload as WirePayloadMap['HELLO'];
      this.remotePeerInfo = { player: p.player, version: p.version };
    }

    if (env.type === 'BYE') {
      const p = env.payload as WirePayloadMap['BYE'];
      this.receivedBye = true;
      this.intentionallyClosed = true;
      this.stopHeartbeat();
      const oldConn = this.conn;
      this.conn = null;
      if (oldConn) {
        try {
          oldConn.close();
        } catch {
          // Ignore close error after peer BYE.
        }
      }
      this.setStatus('disconnected', p.reason || 'Opponent left the room.');
      return;
    }

    if (env.type === 'ACTION_PACKET') {
      const p = env.payload as WirePayloadMap['ACTION_PACKET'];
      try {
        // Extra integrity verification on the compact 12-byte action packet.
        decodeActionPacket(hexToPacket(p.packetHex));
      } catch {
        return;
      }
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

  private attachConnection(conn: DataConnectionLike): void {
    if (this.conn && this.conn !== conn) {
      try {
        conn.close();
      } catch {
        // Reject extra peers when already paired.
      }
      return;
    }

    this.conn = conn;
    let opened = false;

    const markOpen = () => {
      if (opened || this.intentionallyClosed || this.receivedBye) return;
      opened = true;
      if (this.connectTimer !== null) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.reconnectAttempts = 0;
      this.lastInboundAt = Date.now();
      this.setStatus('connected', `Connected to room ${this.roomCode}.`);
      this.sendEnvelopeInternal('HELLO', {
        player: this.resolveLocalPlayer(),
        version: this.options.protocolVersion,
      });
      this.flushPendingQueue();
      this.startHeartbeat();
    };

    conn.on('open', markOpen);
    conn.on('data', (data) => this.handleIncomingRaw(data));
    conn.on('close', () => {
      if (this.conn === conn) {
        this.conn = null;
      }
      if (!this.intentionallyClosed && !this.receivedBye) {
        this.handleConnectionLost('Peer connection closed.');
      }
    });
    conn.on('error', (err) => {
      if (!this.intentionallyClosed && !this.receivedBye) {
        this.handleConnectionLost(`DataChannel error: ${extractErrorType(err)}`);
      }
    });

    if (conn.open === true) {
      markOpen();
    }
  }

  private handleConnectionLost(reason: string): void {
    this.stopHeartbeat();
    if (this.intentionallyClosed) return;

    if (this.role === 'guest' && this.roomCode) {
      this.scheduleGuestReconnect(reason);
      return;
    }

    // Host stays alive on its room ID waiting for the guest to reconnect.
    if (this.role === 'host' && this.peer && !this.peer.destroyed) {
      this.setStatus('waiting_peer', `${reason} Waiting for opponent to reconnect...`);
      return;
    }

    this.setStatus('disconnected', reason);
  }

  private scheduleGuestReconnect(reason: string): void {
    if (this.reconnectTimer !== null || this.intentionallyClosed || !this.roomCode) {
      return;
    }
    if (this.reconnectAttempts >= this.options.reconnectMaxAttempts) {
      this.setStatus(
        'error',
        `Unable to reach room ${this.roomCode} after ${this.options.reconnectMaxAttempts} retries.`
      );
      return;
    }
    const attempt = this.reconnectAttempts + 1;
    this.reconnectAttempts = attempt;
    const delayMs =
      this.options.reconnectBaseDelayMs *
      Math.pow(NETPLAY_TIMINGS.RECONNECT_BACKOFF_FACTOR, attempt - 1);

    this.setStatus(
      'reconnecting',
      `${reason} Reconnecting (${attempt}/${this.options.reconnectMaxAttempts})...`
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.intentionallyClosed || !this.roomCode) return;
      if (this.peer && !this.peer.destroyed) {
        if (this.peer.disconnected && typeof this.peer.reconnect === 'function') {
          try {
            this.peer.reconnect();
          } catch {
            // Fall through to connect attempt.
          }
        }
        this.openGuestDataChannel(this.roomCode);
      } else {
        void this.joinRoom(this.roomCode).catch(() => {
          // Error status already emitted inside joinRoom.
        });
      }
    }, delayMs);
  }

  private openGuestDataChannel(roomCode: string): void {
    if (!this.peer || this.intentionallyClosed) return;
    const hostPeerId = buildPeerId(roomCode);
    const conn = this.peer.connect(hostPeerId, {
      reliable: true,
      serialization: 'raw',
    });
    this.attachConnection(conn);

    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
    }
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.status !== 'connected' && !this.intentionallyClosed) {
        if (this.conn) {
          try {
            this.conn.close();
          } catch {
            // Ignore close error on timeout.
          }
          this.conn = null;
        }
        this.handleConnectionLost('Connection timed out.');
      }
    }, this.options.connectTimeoutMs);
  }

  async createRoom(preferredCode?: string): Promise<string> {
    this.disconnect();
    this.intentionallyClosed = false;
    this.receivedBye = false;
    this.role = 'host';
    this.localPlayer = 'p1';
    this.reconnectAttempts = 0;

    const factory = this.options.peerFactory ?? defaultPeerFactory;
    const explicit = preferredCode ? preferredCode.trim().toUpperCase() : '';
    if (preferredCode !== undefined && !isValidRoomCode(explicit)) {
      const err = new Error(`Invalid room code "${preferredCode}"`);
      this.setStatus('error', err.message);
      throw err;
    }
    const hasExplicitCode = explicit.length > 0;
    const maxCodeAttempts = hasExplicitCode ? 1 : 3;

    this.setStatus('connecting', 'Allocating P2P room ID...');

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < maxCodeAttempts; attempt++) {
      if (this.intentionallyClosed) {
        return '';
      }
      const code = hasExplicitCode ? explicit : generateRoomCode();
      const peerId = buildPeerId(code);
      try {
        const peer = await factory(peerId, this.buildPeerOptions());
        if (this.intentionallyClosed) {
          try {
            peer.destroy();
          } catch {
            // Ignore destroy error after disconnect.
          }
          return '';
        }
        this.peer = peer;
        this.roomCode = code;

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          let openTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
            openTimer = null;
            finishReject(new Error('Signaling open timed out.'));
          }, this.options.connectTimeoutMs);

          const clearOpenTimer = () => {
            if (openTimer !== null) {
              clearTimeout(openTimer);
              openTimer = null;
            }
          };

          const finishResolve = () => {
            if (settled) return;
            settled = true;
            clearOpenTimer();
            resolve();
          };
          const finishReject = (err: unknown) => {
            if (settled) return;
            settled = true;
            clearOpenTimer();
            reject(err);
          };

          const handleOpen = () => {
            if (this.intentionallyClosed) {
              finishReject(new Error('Transport disconnected'));
              return;
            }
            this.setStatus('waiting_peer', `Room ${code} open — waiting for opponent...`);
            finishResolve();
          };

          peer.on('open', handleOpen);

          peer.on('connection', (incoming) => {
            this.attachConnection(incoming as DataConnectionLike);
          });

          peer.on('disconnected', () => {
            if (!this.intentionallyClosed) {
              this.setStatus('reconnecting', 'Signaling socket lost — reconnecting...');
              if (typeof peer.reconnect === 'function') {
                try {
                  peer.reconnect();
                } catch {
                  // Wait for manual retry or error event.
                }
              }
            }
          });

          peer.on('error', (err) => {
            if (!settled) {
              finishReject(err);
              return;
            }
            if (!this.intentionallyClosed) {
              this.setStatus('error', `PeerJS error: ${extractErrorType(err)}`);
            }
          });

          if (peer.open === true) {
            handleOpen();
          }
        });

        return code;
      } catch (err) {
        lastErr = err;
        this.cleanupPeerOnly();
        if (this.intentionallyClosed) {
          return '';
        }
        const errType = extractErrorType(err);
        if (errType === 'unavailable-id' && attempt + 1 < maxCodeAttempts) {
          continue;
        }
        break;
      }
    }

    if (this.intentionallyClosed) {
      return '';
    }
    const msg = `Failed to create P2P room: ${extractErrorType(lastErr)}`;
    this.setStatus('error', msg);
    throw lastErr instanceof Error ? lastErr : new Error(msg);
  }

  async joinRoom(roomCode: string): Promise<void> {
    const normalized = roomCode.trim().toUpperCase();
    if (!isValidRoomCode(normalized)) {
      const err = new Error(`Invalid room code "${roomCode}"`);
      this.setStatus('error', err.message);
      throw err;
    }

    const isRetry =
      this.role === 'guest' && this.roomCode === normalized && this.reconnectAttempts > 0;
    if (!isRetry) {
      this.disconnect();
      this.reconnectAttempts = 0;
    } else {
      this.cleanupPeerOnly();
    }

    this.intentionallyClosed = false;
    this.receivedBye = false;
    this.role = 'guest';
    if (!isRetry || this.localPlayer === null) {
      this.localPlayer = 'p2';
    }
    this.roomCode = normalized;
    this.setStatus('connecting', `Connecting to room ${normalized}...`);

    const factory = this.options.peerFactory ?? defaultPeerFactory;
    try {
      const peer = await factory(undefined, this.buildPeerOptions());
      if (this.intentionallyClosed) {
        try {
          peer.destroy();
        } catch {
          // Ignore destroy error after disconnect.
        }
        return;
      }
      this.peer = peer;

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let openTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
          openTimer = null;
          finishReject(new Error('Signaling open timed out.'));
        }, this.options.connectTimeoutMs);

        const clearOpenTimer = () => {
          if (openTimer !== null) {
            clearTimeout(openTimer);
            openTimer = null;
          }
        };

        const finishResolve = () => {
          if (settled) return;
          settled = true;
          clearOpenTimer();
          resolve();
        };
        const finishReject = (err: unknown) => {
          if (settled) return;
          settled = true;
          clearOpenTimer();
          reject(err);
        };

        const handleOpen = () => {
          if (this.intentionallyClosed) {
            finishReject(new Error('Transport disconnected'));
            return;
          }
          this.openGuestDataChannel(normalized);
          finishResolve();
        };

        peer.on('open', handleOpen);

        peer.on('error', (err) => {
          const errType = extractErrorType(err);
          if (!settled) {
            finishReject(err);
            return;
          }
          if (!this.intentionallyClosed) {
            this.handleConnectionLost(`PeerJS error: ${errType}`);
          }
        });

        peer.on('disconnected', () => {
          if (!this.intentionallyClosed && this.status !== 'connected') {
            this.handleConnectionLost('Signaling socket disconnected.');
          }
        });

        if (peer.open === true) {
          handleOpen();
        }
      });
    } catch (err) {
      this.cleanupPeerOnly();
      if (this.intentionallyClosed) {
        return;
      }
      const msg = `Failed to join room ${normalized}: ${extractErrorType(err)}`;
      this.setStatus('error', msg);
      throw err instanceof Error ? err : new Error(msg);
    }
  }

  send(msg: NetMessage): void {
    if (!this.role || !this.roomCode) return;
    const defaultHostPlayer: PlayerId = this.resolveLocalPlayer();
    const env = netMessageToWireEnvelope(
      msg,
      {
        roomCode: this.roomCode,
        sender: this.role,
        seq: ++this.seqCounter,
      },
      defaultHostPlayer
    );
    const json = serializeWireEnvelope(env);
    this.sendRaw(json);
  }

  sendEnvelope<T extends WireMessageType>(type: T, payload: WirePayloadMap[T]): void {
    this.sendEnvelopeInternal(type, payload);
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
      // Fallback already set; still report mismatch.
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
    this.sendEnvelopeInternal('STATE_RESYNC_REQUEST', {
      player,
      reason: reason.slice(0, 128),
      lastKnownSeq: Math.max(0, Math.floor(lastKnownSeq)),
      ...(localStateHash ? { localStateHash: localStateHash.toLowerCase() } : {}),
    });
  }

  sendResyncSnapshot(state: GameState, targetPlayer?: PlayerId): void {
    const snapshot = targetPlayer ? getVisibleState(state, targetPlayer) : state;
    this.sendEnvelopeInternal('STATE_RESYNC_SNAPSHOT', {
      matchId: state.matchId,
      stateHash: state.stateHash,
      actionSeq: state.actionSeq,
      state: snapshot,
    });
  }

  disconnect(): void {
    const hadSession = this.peer !== null || this.conn !== null || this.roomCode !== null;
    this.intentionallyClosed = true;
    this.clearTimers();

    if (this.conn && this.conn.open !== false && this.role) {
      try {
        const bye = createWireEnvelope(
          {
            roomCode: this.roomCode ?? '',
            sender: this.role,
            seq: ++this.seqCounter,
          },
          'BYE',
          {
            player: this.resolveLocalPlayer(),
            reason: 'Peer disconnected cleanly.',
          }
        );
        this.conn.send(serializeWireEnvelope(bye));
      } catch {
        // Best-effort farewell frame
      }
    }

    this.cleanupPeerOnly();
    this.pendingQueue.length = 0;
    this.roomCode = null;
    this.role = null;
    this.localPlayer = null;
    this.latencyMs = null;
    this.remotePeerInfo = null;
    this.lastInboundAt = 0;

    if (hadSession) {
      this.setStatus('disconnected', 'Disconnected from P2P room.');
    }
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
    return this.latencyMs;
  }

  getRemotePeerInfo(): RemotePeerInfo | null {
    return this.remotePeerInfo;
  }
}
