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
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { normalizeMapId, sanitizeTraderHandle, type RankedPlaylistId } from '../core';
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
  | 'completed'
  | 'disputed';

export type RankedQueueEndReason = '' | 'forfeit' | 'confirmed' | 'disputed';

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

export interface RankedQueueRotationCandidate {
  playlistId: RankedPlaylistId;
  mapId: string;
}

export interface JoinRankedQueueParams {
  uid: string;
  traderHandle: string;
  tradingShares: number;
  playlistId: RankedPlaylistId;
  mapIdsForTier: readonly string[];
  requiredMapId?: string;
  /** Optional cross-tier limited-time rotation (e.g. December Medium + Large holiday boards). */
  rotationCandidates?: readonly RankedQueueRotationCandidate[];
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
  /** Re-scans waiting tickets with a widened `maxSharesDiff` while hosting; claims a match if found. */
  expandSearch?: (newMaxSharesDiff: number) => Promise<boolean>;
}

const DEFAULT_MAX_SHARES_DIFF = 400;
const STALE_TICKET_MS = 15 * 60 * 1000;
const QUEUE_ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateQueueRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += QUEUE_ROOM_CODE_ALPHABET[Math.floor(Math.random() * QUEUE_ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function clampShares(shares: number): number {
  if (!Number.isFinite(shares)) return 1000;
  return Math.max(0, Math.min(10000, Math.round(shares)));
}

function getFirestoreErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

function isExpectedClaimContention(err: unknown): boolean {
  const code = getFirestoreErrorCode(err);
  return (
    code === 'failed-precondition' ||
    code === 'aborted' ||
    code === 'not-found' ||
    code === 'permission-denied'
  );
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
  maxSharesDiff = DEFAULT_MAX_SHARES_DIFF,
  requiredMapId?: string
): RankedQueueTicket[] {
  const normalizedRequired = requiredMapId ? normalizeMapId(requiredMapId) : undefined;
  return tickets
    .filter(
      (t) =>
        t.status === 'waiting' &&
        t.hostUid !== '' &&
        t.hostUid !== myUid &&
        t.guestUid === '' &&
        (!normalizedRequired || normalizeMapId(t.mapId) === normalizedRequired) &&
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
 * Fetch a single ranked queue ticket by ID (used for pending-claim reconciliation).
 */
export async function fetchRankedTicket(ticketId: string): Promise<RankedQueueTicket | null> {
  const ticketPath = `${RANKED_QUEUE_COLLECTION}/${ticketId}`;
  try {
    const snap = await getDoc(doc(db, RANKED_QUEUE_COLLECTION, ticketId));
    if (!snap.exists()) return null;
    return parseTicket(snap.id, snap.data() as Record<string, unknown>);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, ticketPath);
    }
    throw err;
  }
}

/**
 * Subscribe to live updates on a matched ranked queue ticket (e.g., to detect
 * opponent outcome confirmation so the first reporter can atomically claim Shares).
 */
export function subscribeToRankedTicket(
  ticketId: string,
  onUpdate: (ticket: RankedQueueTicket) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const ticketPath = `${RANKED_QUEUE_COLLECTION}/${ticketId}`;
  const docRef = doc(db, RANKED_QUEUE_COLLECTION, ticketId);
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) return;
      onUpdate(parseTicket(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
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
}

async function queryWaitingTickets(playlistId: RankedPlaylistId): Promise<RankedQueueTicket[]> {
  const nowMs = Date.now();
  const orderedQ = query(
    collection(db, RANKED_QUEUE_COLLECTION),
    where('status', '==', 'waiting'),
    where('playlistId', '==', playlistId),
    orderBy('createdAt', 'desc'),
    limit(25)
  );

  let snap;
  try {
    snap = await getDocs(orderedQ);
  } catch (err) {
    // Fallback to unordered query if composite index is not yet deployed
    if (getFirestoreErrorCode(err) === 'failed-precondition') {
      const fallbackQ = query(
        collection(db, RANKED_QUEUE_COLLECTION),
        where('status', '==', 'waiting'),
        where('playlistId', '==', playlistId),
        limit(25)
      );
      snap = await getDocs(fallbackQ);
    } else {
      throw err;
    }
  }

  return snap.docs
    .map((d) => parseTicket(d.id, d.data() as Record<string, unknown>))
    .filter((t) => {
      const createdMs = getTicketCreatedAtMs(t);
      return createdMs === 0 || nowMs - createdMs <= STALE_TICKET_MS;
    });
}

async function attemptClaimFromCandidates(
  candidates: readonly RankedQueueTicket[],
  uid: string,
  safeHandle: string,
  safeShares: number
): Promise<RankedQueueTicket | null> {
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
      if (claimed) return claimed;
    } catch (err) {
      // Only continue on expected contention; rethrow auth/network/quota failures
      if (isExpectedClaimContention(err)) {
        continue;
      }
      throw err;
    }
  }
  return null;
}

/**
 * Idempotent two-party outcome reporting transaction for a matched ranked ticket.
 * Supports self-forfeit, outcome proposal, opponent confirmation, and terminal dispute on conflict.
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

      if (current.status === 'completed' || current.status === 'disputed') {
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
        // Conflicting outcome report: transition to terminal 'disputed' state instead of infinite ping-pong
        tx.update(ticketRef, {
          status: 'disputed',
          endReason: 'disputed',
          pendingClaimBy: '',
          pendingWinnerUid: '',
          updatedAt: serverTimestamp(),
        });
        return {
          ...current,
          status: 'disputed' as const,
          endReason: 'disputed' as const,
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

export function findMatchingRotationTickets(
  tickets: readonly RankedQueueTicket[],
  myUid: string,
  myShares: number,
  maxSharesDiff: number,
  rotationCandidates: readonly RankedQueueRotationCandidate[]
): RankedQueueTicket[] {
  const allowedKeys = new Set(
    rotationCandidates.map((c) => `${c.playlistId}:${normalizeMapId(c.mapId)}`)
  );
  return tickets
    .filter(
      (t) =>
        t.status === 'waiting' &&
        t.hostUid !== '' &&
        t.hostUid !== myUid &&
        t.guestUid === '' &&
        allowedKeys.has(`${t.playlistId}:${normalizeMapId(t.mapId)}`) &&
        Math.abs(t.hostShares - myShares) <= maxSharesDiff
    )
    .sort((a, b) => {
      const diffA = Math.abs(a.hostShares - myShares);
      const diffB = Math.abs(b.hostShares - myShares);
      if (diffA !== diffB) return diffA - diffB;
      return getTicketCreatedAtMs(a) - getTicketCreatedAtMs(b);
    });
}

function pickRandomRotationCandidate(
  candidates: readonly RankedQueueRotationCandidate[]
): RankedQueueRotationCandidate {
  const idx = Math.floor(Math.random() * candidates.length);
  return candidates[idx] ?? candidates[0];
}

async function queryWaitingTicketsForRotation(
  rotationCandidates: readonly RankedQueueRotationCandidate[]
): Promise<RankedQueueTicket[]> {
  const distinctPlaylists = Array.from(new Set(rotationCandidates.map((c) => c.playlistId)));
  const lists = await Promise.all(distinctPlaylists.map((pid) => queryWaitingTickets(pid)));
  return lists.flat();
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
    requiredMapId,
    rotationCandidates,
    maxSharesDiff = DEFAULT_MAX_SHARES_DIFF,
    onUpdate,
    onMatched,
    onError,
  } = params;

  const normalizedRequiredMapId = requiredMapId ? normalizeMapId(requiredMapId) : undefined;
  const normalizedRotation = rotationCandidates?.map((c) => ({
    playlistId: c.playlistId,
    mapId: normalizeMapId(c.mapId),
  }));
  const hasRotation = Boolean(normalizedRotation && normalizedRotation.length > 0);
  const safeHandle = sanitizeTraderHandle(traderHandle);
  const safeShares = clampShares(tradingShares);

  // 1. Query currently waiting tickets for the requested playlist (or rotation playlists)
  let waitingTickets: RankedQueueTicket[] = [];
  try {
    waitingTickets = hasRotation
      ? await queryWaitingTicketsForRotation(normalizedRotation!)
      : await queryWaitingTickets(playlistId);
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, RANKED_QUEUE_COLLECTION);
    }
    throw err;
  }

  // 2. Attempt atomic transaction claim on the closest compatible waiting ticket
  const candidates = hasRotation
    ? findMatchingRotationTickets(waitingTickets, uid, safeShares, maxSharesDiff, normalizedRotation!)
    : findMatchingTickets(waitingTickets, uid, safeShares, maxSharesDiff, normalizedRequiredMapId);
  const initialClaim = await attemptClaimFromCandidates(candidates, uid, safeHandle, safeShares);
  if (initialClaim) {
    onUpdate?.(initialClaim);
    onMatched(initialClaim, 'guest');

    return {
      cancel: async () => {
        // Ticket is already matched; guest does not cancel waiting tickets.
      },
      markCompleted: async (opts) => {
        if (opts?.winnerUid || opts?.isForfeit) {
          await reportRankedMatchOutcome(initialClaim.ticketId, {
            myUid: uid,
            winnerUid: opts.winnerUid ?? '',
            isForfeit: opts.isForfeit,
          });
        }
      },
    };
  }

  // 3. No compatible waiting ticket found — create a new waiting ticket as host
  const docRef = doc(collection(db, RANKED_QUEUE_COLLECTION));
  const ticketId = docRef.id;
  const ticketPath = `${RANKED_QUEUE_COLLECTION}/${ticketId}`;
  const pickedRotation = hasRotation ? pickRandomRotationCandidate(normalizedRotation!) : null;
  const ticketPlaylistId: RankedPlaylistId = pickedRotation ? pickedRotation.playlistId : playlistId;
  const ticketMapId = pickedRotation
    ? pickedRotation.mapId
    : normalizedRequiredMapId || pickRandomMapId(mapIdsForTier.map((id) => normalizeMapId(id)));

  const baseTicketFields = {
    ticketId,
    playlistId: ticketPlaylistId,
    status: 'waiting' as const,
    hostUid: uid,
    hostHandle: safeHandle,
    hostShares: safeShares,
    guestUid: '',
    guestHandle: '',
    guestShares: 0,
    roomCode: generateQueueRoomCode(),
    mapId: ticketMapId,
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
  let cancelledLocally = false;
  let unsub: Unsubscribe | null = null;

  const stopListening = (): void => {
    if (unsub) {
      unsub();
      unsub = null;
    }
  };

  const cancelHostTicketTransactionally = async (): Promise<boolean> => {
    try {
      return await runTransaction(db, async (tx) => {
        const snap = await tx.get(docRef);
        if (!snap.exists()) return false;
        const current = parseTicket(snap.id, snap.data() as Record<string, unknown>);
        latestTicket = current;
        if (current.status !== 'waiting') return false;
        tx.update(docRef, {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
        latestTicket = { ...current, status: 'cancelled' };
        return true;
      });
    } catch (err) {
      if (isExpectedClaimContention(err)) {
        return false;
      }
      if (isFirestorePermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, ticketPath);
      }
      throw err;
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
      } else if (
        updated.status === 'cancelled' ||
        updated.status === 'completed' ||
        updated.status === 'disputed'
      ) {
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
      cancelledLocally = true;
      stopListening();
      if (latestTicket.status !== 'waiting') return;
      await cancelHostTicketTransactionally();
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
    expandSearch: async (newMaxSharesDiff: number) => {
      if (matchedEmitted || cancelledLocally || latestTicket.status !== 'waiting') {
        return false;
      }
      try {
        const freshWaiting = hasRotation
          ? await queryWaitingTicketsForRotation(rotationCandidates!)
          : await queryWaitingTickets(playlistId);
        const filtered = freshWaiting.filter((t) => t.ticketId !== ticketId);
        const widerCandidates = hasRotation
          ? findMatchingRotationTickets(filtered, uid, safeShares, newMaxSharesDiff, rotationCandidates!)
          : findMatchingTickets(filtered, uid, safeShares, newMaxSharesDiff, requiredMapId);
        if (widerCandidates.length === 0) return false;

        // First cancel our own waiting ticket atomically so we cannot double-match
        const cancelled = await cancelHostTicketTransactionally();
        if (!cancelled || matchedEmitted || cancelledLocally) return false;

        const claimed = await attemptClaimFromCandidates(
          widerCandidates,
          uid,
          safeHandle,
          safeShares
        );
        if (claimed) {
          matchedEmitted = true;
          stopListening();
          onUpdate?.(claimed);
          onMatched(claimed, 'guest');
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
  };
}
