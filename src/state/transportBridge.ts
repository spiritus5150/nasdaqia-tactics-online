/**
 * Nasdaqia Tactics Online v1 — PeerJS / P2P Transport Adapter Bridge (Milestone 4 Hook)
 *
 * Exposes `NetTransport`, `TransportAdapter`, `registerTransportFactory(fn)`, and
 * a graceful stub adapter when Milestone 4 `netplay-p2p` has not registered yet.
 */

import type { Action, MatchRules, PlayerId } from '../core';

export type TransportStatus =
  | 'idle'
  | 'connecting'
  | 'waiting_peer'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error'
  | 'stub';

export type NetMessage =
  | { type: 'HELLO'; roomCode: string; player: PlayerId; version: string }
  | { type: 'MATCH_SETUP'; rules: MatchRules; matchSeed: number }
  | { type: 'BLIND_PICK_COMMIT'; player: PlayerId; hash: string }
  | { type: 'BLIND_PICK_REVEAL'; player: PlayerId; goddessId: string; salt: string }
  | { type: 'DRAFT_SUBMIT'; player: PlayerId; unitIds: string[] }
  | { type: 'ACTION'; action: Action; packetHex?: string; stateHashAfter?: string }
  | { type: 'REMATCH_REQUEST'; player: PlayerId }
  | { type: 'CHAT_PING'; player: PlayerId; emote: string };

export interface NetTransport {
  createRoom(preferredCode?: string): Promise<string>;
  joinRoom(roomCode: string): Promise<void>;
  send(msg: NetMessage): void;
  onMessage(cb: (msg: NetMessage) => void): () => void;
  onStatus(cb: (status: TransportStatus, detail?: string) => void): () => void;
  disconnect(): void;
  getRoomCode(): string | null;
}

export type TransportAdapter = NetTransport;
export type TransportFactory = () => NetTransport;

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function buildStubTransport(): NetTransport {
  let roomCode: string | null = null;
  const msgListeners = new Set<(msg: NetMessage) => void>();
  const statusListeners = new Set<(status: TransportStatus, detail?: string) => void>();

  const emitStatus = (status: TransportStatus, detail?: string) => {
    for (const cb of statusListeners) cb(status, detail);
  };

  return {
    async createRoom(preferredCode?: string) {
      roomCode = (preferredCode || generateRoomCode()).toUpperCase().slice(0, 4);
      emitStatus(
        'stub',
        'PeerJS module connecting in v1 online lobby — room code staged locally.'
      );
      return roomCode;
    },
    async joinRoom(code: string) {
      roomCode = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      emitStatus(
        'stub',
        `PeerJS module connecting in v1 online lobby — ready to pair with room ${roomCode}.`
      );
    },
    send() {
      // No-op until Milestone 4 netplay-p2p registers the live PeerJS transport.
    },
    onMessage(cb) {
      msgListeners.add(cb);
      return () => msgListeners.delete(cb);
    },
    onStatus(cb) {
      statusListeners.add(cb);
      cb('idle', 'PeerJS transport awaiting connection module.');
      return () => statusListeners.delete(cb);
    },
    disconnect() {
      roomCode = null;
      msgListeners.clear();
      emitStatus('disconnected', 'Disconnected from lobby.');
    },
    getRoomCode() {
      return roomCode;
    },
  };
}

let customFactory: TransportFactory | null = null;
let transportLoadPromise: Promise<void> | null = null;

export function registerTransportFactory(factory: TransportFactory): void {
  customFactory = factory;
}

export function hasRegisteredTransport(): boolean {
  return customFactory !== null;
}

export function ensureTransportLoaded(): Promise<void> {
  if (customFactory !== null) {
    return Promise.resolve();
  }
  if (!transportLoadPromise) {
    transportLoadPromise = import('../net')
      .then((mod) => {
        if (customFactory === null && typeof mod.registerNasdaqiaNetplay === 'function') {
          mod.registerNasdaqiaNetplay();
        }
      })
      .catch(() => {
        // Fallback to stub transport if netplay bundle fails to load
      });
  }
  return transportLoadPromise;
}

export function createTransport(): NetTransport {
  return customFactory ? customFactory() : buildStubTransport();
}

export async function createTransportAsync(): Promise<NetTransport> {
  await ensureTransportLoaded();
  return createTransport();
}
