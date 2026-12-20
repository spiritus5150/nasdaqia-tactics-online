/**
 * Nasdaqia Tactics Online v1.8 — Ranked PvP Matchmaking Queue (`/ranked_queue/{ticketId}`)
 *
 * Atomic Firestore transaction claiming for waiting opponents, real-time
 * `onSnapshot` subscription when hosting a new queue ticket, and idempotent
 * two-party outcome reporting (`forfeit`, `propose`, `confirm`, `reject`).
 */

import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { sanitizeTraderHandle, type RankedPlaylistId } from '../core';
import { generateRoomCode } from '../net/RoomLobby';
import {
  db,
  handleFirestoreError,
  isFirestorePermissionError,
  OperationType,
} from './client';

export const RANKED_QUEUE_COLLECTION = 'ranked_queue';

export type RankedQueueStatus =
  | 'waiting'
  | 'matched'
  | 'pending_outcome'
  | 'cancelled'
  | 'completed';

export type RankedQueueEndReason = '' | 'forfeit' | 'confirmed';

export interface RankedQueueTicket {
  ticketId: string;
  playlistId: RankedPlaylistId;
  status: RankedQueueStatus;
  hostUid: string;
  hostHandle: string;
  hostShares: number;
  guestUid: string;
  guestHandle: string;
  guestShares: number;
  roomCode: string;
  mapId: string;
  matchSeed: number;
  pendingClaimBy: string;
  pendingWinnerUid: string;
  winnerUid: string;
  endReason: RankedQueueEndReason;
  hostTradingClaimed: boolean;
  guestTradingClaimed: boolean;
  createdAt?: Timestamp | { toMillis(): number } | null;
  updatedAt?: Timestamp | { toMillis(): number } | null;
  /** Optional numeric fallback used only in pure client/test sorting; never written to Firestore. */
  createdAtMs?: number;
}

export interface JoinRankedQueueParams {
  uid: string;
  traderHandle: string;
  tradingShares: number;
  playlistId: RankedPlaylistId;
  mapIdsForTier: readonly string[];
  maxSharesDiff?: number;
  onUpdate?: (ticket: RankedQueueTicket) => void;
  onMatched: (ticket: RankedQueueTicket, role: 'host' | 'guest') => void;
  onError?: (error: Error) => void;
}

export interface ReportRankedOutcomeParams {
  myUid: string;
  winnerUid: string;
  isForfeit?: boolean;
}

export interface RankedQueueHandle {
  cancel: () => Promise<void>;
  markCompleted: (opts?: { winnerUid?: string; isForfeit?: boolean }) => Promise<void>;
}

const DEFAULT_MAX_SHARES_DIFF = 400;
const STALE_TICKET_MS = 15 * 60 * 1000;

function clampShares(shares: number): number {
  if (!Number.isFinite(shares)) return 1000;
  return Math.max(0, Math.min(10000, Math.round(shares)));
}

export function getTicketCreatedAtMs(ticket: Pick<RankedQueueTicket, 'createdAt' | 'createdAtMs'>): number {
  if (ticket.createdAt && typeof ticket.createdAt.toMillis === 'function') {
    const ms = ticket.createdAt.toMillis();
    if (Number.isFinite(ms)) return ms;
  }
  if (typeof ticket.createdAtMs === 'number' && Number.isFinite(ticket.createdAtMs)) {
    return ticket.createdAtMs;
  }
  return 0;
}

function parseTicket(id: string, data: Record<string, unknown>): RankedQueueTicket {
  return {
    ticketId: typeof data.ticketId === 'string' ? data.ticketId : id,
    playlistId: (data.playlistId as RankedPlaylistId) ?? 'medium_ranked',
    status: (data.status as RankedQueueStatus) ?? 'waiting',
    hostUid: typeof data.hostUid === 'string' ? data.hostUid : '',
    hostHandle: typeof data.hostHandle === 'string' ? data.hostHandle : 'Trader',
    hostShares: typeof data.hostShares === 'number' ? data.hostShares : 1000,
    guestUid: typeof data.guestUid === 'string' ? data.guestUid : '',
    guestHandle: typeof data.guestHandle === 'string' ? data.guestHandle : '',
    guestShares: typeof data.guestShares === 'number' ? data.guestShares : 0,
    roomCode: typeof data.roomCode === 'string' ? data.roomCode : '',
    mapId: typeof data.mapId === 'string' ? data.mapId : '',
    matchSeed: typeof data.matchSeed === 'number' ? data.matchSeed : 1,
    pendingClaimBy: typeof data.pendingClaimBy === 'string' ? data.pendingClaimBy : '',
    pendingWinnerUid: typeof data.pendingWinnerUid === 'string' ? data.pendingWinnerUid : '',
    winnerUid: typeof data.winnerUid === 'string' ? data.winnerUid : '',
    endReason: (data.endReason as RankedQueueEndReason) ?? '',
    hostTradingClaimed: Boolean(data.hostTradingClaimed),
    guestTradingClaimed: Boolean(data.guestTradingClaimed),
    createdAt: (data.createdAt as Timestamp | undefined) ?? null,
    updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
  };
}

/**
 * Pure helper for matching compatible waiting tickets by Shares proximity and FIFO order.
 */
export function findMatchingTickets(
  tickets: readonly RankedQueueTicket[],
  myUid: string,
  myShares: number,
  maxSharesDiff = DEFAULT_MAX_SHARES_DIFF
): RankedQueueTicket[] {
  return tickets
    .filter(
      (t) =>
        t.status === 'waiting' &&
        t.hostUid !== '' &&
        t.hostUid !== myUid &&
        t.guestUid === '' &&
        Math.abs(t.hostShares - myShares) <= maxSharesDiff
    )
    .sort((a, b) => {
      const diffA = Math.abs(a.hostShares - myShares);
      const diffB = Math.abs(b.hostShares - myShares);
      if (diffA !== diffB) return diffA - diffB;
      return getTicketCreatedAtMs(a) - getTicketCreatedAtMs(b);
    });
}

function pickRandomMapId(mapIdsForTier: readonly string[]): string {
  if (mapIdsForTier.length === 0) return 'exchange_floor';
  const idx = Math.floor(Math.random() * mapIdsForTier.length);
  return mapIdsForTier[idx] ?? mapIdsForTier[0];
}

function generateMatchSeed(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

/**
 * Idempotent two-party outcome reporting transaction for a matched ranked ticket.
 * Supports self-forfeit, outcome proposal, opponent confirmation, and mismatch rejection.
 */
export async function reportRankedMatchOutcome(
  ticketId: string,
  params: ReportRankedOutcomeParams
): Promise<RankedQueueTicket | null> {
  const { myUid, winnerUid, isForfeit = false } = params;
  const ticketPath = `${RANKED_QUEUE_COLLECTION}/${ticketId}`;
  const ticketRef = doc(db, RANKED_QUEUE_COLLECTION, ticketId);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ticketRef);
      if (!snap.exists()) return null;
      const current = parseTicket(snap.id, snap.data() as Record<string, unknown>);

      if (current.status === 'completed') {
        return current;
      }

      if (current.hostUid !== myUid && current.guestUid !== myUid) {
        return current;
      }

      if (isForfeit && (current.status === 'matched' || current.status === 'pending_outcome')) {
        const opponentUid = myUid === current.hostUid ? current.guestUid : current.hostUid;
        tx.update(ticketRef, {
          status: 'completed',
          winnerUid: opponentUid,
          endReason: 'forfeit',
          pendingClaimBy: '',
          pendingWinnerUid: '',
          updatedAt: serverTimestamp(),
        });
        return {
          ...current,
          status: 'completed' as const,
          winnerUid: opponentUid,
          endReason: 'forfeit' as const,
          pendingClaimBy: '',
          pendingWinnerUid: '',
        };
      }

      if (current.status === 'matched') {
        tx.update(ticketRef, {
          status: 'pending_outcome',
          pendingClaimBy: myUid,
          pendingWinnerUid: winnerUid,
          updatedAt: serverTimestamp(),
        });
        return {
          ...current,
          status: 'pending_outcome' as const,
          pendingClaimBy: myUid,
          pendingWinnerUid: winnerUid,
        };
      }

      if (current.status === 'pending_outcome') {
        if (current.pendingClaimBy === myUid) {
          return current;
        }
        if (current.pendingWinnerUid === winnerUid) {
          tx.update(ticketRef, {
            status: 'completed',
            winnerUid: current.pendingWinnerUid,
            endReason: 'confirmed',
            pendingClaimBy: '',
            pendingWinnerUid: '',
            updatedAt: serverTimestamp(),
          });
          return {
            ...current,
            status: 'completed' as const,
            winnerUid: current.pendingWinnerUid,
            endReason: 'confirmed' as const,
            pendingClaimBy: '',
            pendingWinnerUid: '',
          };
        }
        tx.update(ticketRef, {
          status: 'matched',
          pendingClaimBy: '',
          pendingWinnerUid: '',
          updatedAt: serverTimestamp(),
        });
        return {
          ...current,
          status: 'matched' as const,
          pendingClaimBy: '',
          pendingWinnerUid: '',
        };
      }

      return current;
    });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, ticketPath);
    }
    throw err;
  }
}

export async function joinOrCreateRankedQueue(
  params: JoinRankedQueueParams
): Promise<RankedQueueHandle> {
  const {
    uid,
    traderHandle,
    tradingShares,
    playlistId,
    mapIdsForTier,
    maxSharesDiff = DEFAULT_MAX_SHARES_DIFF,
    onUpdate,
    onMatched,
    onError,
  } = params;

  const safeHandle = sanitizeTraderHandle(traderHandle);
  const safeShares = clampShares(tradingShares);

  // 1. Query currently waiting tickets for the requested playlist
  let waitingTickets: RankedQueueTicket[] = [];
  try {
    const q = query(
      collection(db, RANKED_QUEUE_COLLECTION),
      where('status', '==', 'waiting'),
      where('playlistId', '==', playlistId),
      limit(25)
    );
    const snap = await getDocs(q);
    const nowMs = Date.now();
    waitingTickets = snap.docs
      .map((d) => parseTicket(d.id, d.data() as Record<string, unknown>))
      .filter((t) => {
        const createdMs = getTicketCreatedAtMs(t);
        return createdMs === 0 || nowMs - createdMs <= STALE_TICKET_MS;
      });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, RANKED_QUEUE_COLLECTION);
    }
    throw err;
  }

  // 2. Attempt atomic transaction claim on the closest compatible waiting ticket
  const candidates = findMatchingTickets(waitingTickets, uid, safeShares, maxSharesDiff);
  for (const candidate of candidates) {
    const ticketRef = doc(db, RANKED_QUEUE_COLLECTION, candidate.ticketId);
    try {
      const claimed = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) return null;
        const current = parseTicket(snap.id, snap.data() as Record<string, unknown>);
        if (
          current.status !== 'waiting' ||
          current.guestUid !== '' ||
          current.hostUid === uid
        ) {
          return null;
        }
        tx.update(ticketRef, {
          status: 'matched',
          guestUid: uid,
          guestHandle: safeHandle,
          guestShares: safeShares,
          updatedAt: serverTimestamp(),
        });
        return {
          ...current,
          status: 'matched' as const,
          guestUid: uid,
          guestHandle: safeHandle,
          guestShares: safeShares,
        };
      });

      if (claimed) {
        onUpdate?.(claimed);
        onMatched(claimed, 'guest');

        return {
          cancel: async () => {
            // Ticket is already matched; guest does not cancel waiting tickets.
          },
          markCompleted: async (opts) => {
            if (opts?.winnerUid || opts?.isForfeit) {
              await reportRankedMatchOutcome(claimed.ticketId, {
                myUid: uid,
                winnerUid: opts.winnerUid ?? '',
                isForfeit: opts.isForfeit,
              });
            }
          },
        };
      }
    } catch {
      // Contention or permission-denied (e.g. claimed concurrently by another guest); continue to next ticket
      continue;
    }
  }

  // 3. No compatible waiting ticket found — create a new waiting ticket as host
  const docRef = doc(collection(db, RANKED_QUEUE_COLLECTION));
  const ticketId = docRef.id;
  const ticketPath = `${RANKED_QUEUE_COLLECTION}/${ticketId}`;

  const baseTicketFields = {
    ticketId,
    playlistId,
    status: 'waiting' as const,
    hostUid: uid,
    hostHandle: safeHandle,
    hostShares: safeShares,
    guestUid: '',
    guestHandle: '',
    guestShares: 0,
    roomCode: generateRoomCode(),
    mapId: pickRandomMapId(mapIdsForTier),
    matchSeed: generateMatchSeed(),
    pendingClaimBy: '',
    pendingWinnerUid: '',
    winnerUid: '',
    endReason: '' as const,
    hostTradingClaimed: false,
    guestTradingClaimed: false,
  };

  try {
    await setDoc(docRef, {
      ...baseTicketFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.CREATE, ticketPath);
    }
    throw err;
  }

  const newTicket: RankedQueueTicket = {
    ...baseTicketFields,
    createdAt: null,
    updatedAt: null,
  };
  onUpdate?.(newTicket);

  let latestTicket: RankedQueueTicket = newTicket;
  let matchedEmitted = false;
  let unsub: Unsubscribe | null = null;

  const stopListening = (): void => {
    if (unsub) {
      unsub();
      unsub = null;
    }
  };

  unsub = onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) return;
      const updated = parseTicket(snap.id, snap.data() as Record<string, unknown>);
      latestTicket = updated;
      onUpdate?.(updated);

      if (updated.status === 'matched' && updated.guestUid !== '' && !matchedEmitted) {
        matchedEmitted = true;
        stopListening();
        onMatched(updated, 'host');
      } else if (updated.status === 'cancelled' || updated.status === 'completed') {
        stopListening();
      }
    },
    (err) => {
      stopListening();
      if (isFirestorePermissionError(err)) {
        try {
          handleFirestoreError(err, OperationType.GET, ticketPath);
        } catch (wrapped) {
          onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          return;
        }
      }
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  return {
    cancel: async () => {
      stopListening();
      if (latestTicket.status !== 'waiting') return;
      try {
        await updateDoc(docRef, {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isFirestorePermissionError(err)) {
          handleFirestoreError(err, OperationType.UPDATE, ticketPath);
        }
        throw err;
      }
    },
    markCompleted: async (opts) => {
      stopListening();
      if (opts?.winnerUid || opts?.isForfeit) {
        await reportRankedMatchOutcome(ticketId, {
          myUid: uid,
          winnerUid: opts.winnerUid ?? '',
          isForfeit: opts.isForfeit,
        });
      }
    },
  };
}
