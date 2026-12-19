/**
 * Nasdaqia Tactics Online v1 — Netplay Module Public Exports & Registration
 *
 * Call `registerNasdaqiaNetplay()` once at app startup (e.g. `src/main.tsx`)
 * to replace the default `transportBridge.ts` stub with live PeerJS WebRTC P2P.
 */

import { registerTransportFactory } from '../state/transportBridge';
import { PeerJSTransport } from './PeerJSTransport';
import type { PeerJSTransportOptions } from './PeerJSTransport';

export * from './RoomLobby';
export * from './TransportAdapter';
export * from './PeerJSTransport';
export * from './LocalHotseatTransport';

export function registerNasdaqiaNetplay(options?: PeerJSTransportOptions): void {
  registerTransportFactory(() => new PeerJSTransport(options));
}
