/**
 * Nasdaqia Tactics Online v1.8 — Cloud Player Profile & PII-Free Leaderboard Sync
 *
 * Collections:
 * - `/users_private/{uid}`: Owner-only profile (email, traderHandle, JSON blobs for rank/career/armies)
 * - `/leaderboard/{uid}`: Authenticated-readable, owner-writable, strictly PII-free rankings
 *   - Profile/Paper syncs preserve cloud `trading*` + `lastTradingTicketId` fields (Rule A)
 *   - Live Trading PvP updates execute atomically via `writeBatch` coupled to a completed `/ranked_queue/{ticketId}` (Rule B)
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  getTierForShares,
  sanitizeTraderHandle,
  type Faction,
  type RankTierId,
} from '../core';
import {
  db,
  handleFirestoreError,
  isFirestorePermissionError,
  OperationType,
} from './client';

export const USERS_PRIVATE_COLLECTION = 'users_private';
export const LEADERBOARD_COLLECTION = 'leaderboard';

const MAX_RANK_STATE_JSON = 16000;
const MAX_CAREER_STATS_JSON = 16000;
const MAX_SAVED_ARMIES_JSON = 32000;

/**
 * Matches `isNewYears2xWindow()` in `firestore.rules` (annual, UTC-offset-safe):
 * Dec 30..31 UTC or Jan 1..2 UTC.
 */
export function isUtcNewYears2xWindow(now: Date = new Date()): boolean {
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  return (month === 12 && day >= 30) || (month === 1 && day <= 2);
}

export interface CloudPlayerProfile {
  uid: string;
  email: string;
  traderHandle: string;
  hasCustomHandle: boolean;
  rankStateJson: string;
  careerStatsJson: string;
  savedArmiesJson: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CloudPlayerProfileInput {
  uid?: string;
  email: string;
  traderHandle: string;
  hasCustomHandle: boolean;
  rankStateJson: string;
  careerStatsJson: string;
  savedArmiesJson: string;
}

export interface LeaderboardEntry {
  uid: string;
  traderHandle: string;
  paperShares: number;
  paperTierId: RankTierId;
  paperWins: number;
  paperLosses: number;
  paperGames: number;
  paperStreak: number;
  tradingShares: number;
  tradingTierId: RankTierId;
  tradingInPlacement: boolean;
  tradingWins: number;
  tradingLosses: number;
  tradingGames: number;
  tradingStreak: number;
  favoriteGoddess: Faction | '';
  totalMatches: number;
  lastTradingTicketId: string;
  updatedAt?: Timestamp | null;
}

export type LeaderboardEntryInput = Omit<
  LeaderboardEntry,
  'uid' | 'updatedAt' | 'lastTradingTicketId'
> & {
  uid?: string;
  lastTradingTicketId?: string;
};

export interface ClaimTradingLeaderboardParams {
  uid: string;
  ticketId: string;
  role: 'host' | 'guest';
  entryInput: LeaderboardEntryInput;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function validateJsonBound(label: string, value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  throw new Error(`${label} exceeds Firestore size limit (${value.length} > ${maxLen} chars)`);
}

export async function fetchCloudProfile(uid: string): Promise<CloudPlayerProfile | null> {
  const path = `${USERS_PRIVATE_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(doc(db, USERS_PRIVATE_COLLECTION, uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: typeof data.uid === 'string' ? data.uid : uid,
      email: typeof data.email === 'string' ? data.email : '',
      traderHandle: sanitizeTraderHandle(
        typeof data.traderHandle === 'string' ? data.traderHandle : 'Trader'
      ),
      hasCustomHandle: Boolean(data.hasCustomHandle),
      rankStateJson: typeof data.rankStateJson === 'string' ? data.rankStateJson : '{}',
      careerStatsJson: typeof data.careerStatsJson === 'string' ? data.careerStatsJson : '{}',
      savedArmiesJson: typeof data.savedArmiesJson === 'string' ? data.savedArmiesJson : '[]',
      createdAt: (data.createdAt as Timestamp | undefined) ?? null,
      updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
    };
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, path);
    }
    throw err;
  }
}

export async function saveCloudProfile(
  uid: string,
  profile: CloudPlayerProfileInput,
  createIfMissing = true
): Promise<void> {
  const path = `${USERS_PRIVATE_COLLECTION}/${uid}`;
  const docRef = doc(db, USERS_PRIVATE_COLLECTION, uid);

  const sanitizedPayload = {
    email: typeof profile.email === 'string' ? profile.email.trim().slice(0, 320) : '',
    traderHandle: sanitizeTraderHandle(profile.traderHandle),
    hasCustomHandle: Boolean(profile.hasCustomHandle),
    rankStateJson: validateJsonBound('rankStateJson', profile.rankStateJson, MAX_RANK_STATE_JSON),
    careerStatsJson: validateJsonBound(
      'careerStatsJson',
      profile.careerStatsJson,
      MAX_CAREER_STATS_JSON
    ),
    savedArmiesJson: validateJsonBound(
      'savedArmiesJson',
      profile.savedArmiesJson,
      MAX_SAVED_ARMIES_JSON
    ),
  };

  let op: OperationType = OperationType.UPDATE;
  try {
    if (createIfMissing) {
      const existing = await getDoc(docRef);
      if (!existing.exists()) {
        op = OperationType.CREATE;
        await setDoc(docRef, {
          uid,
          ...sanitizedPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }
    }

    op = OperationType.UPDATE;
    await updateDoc(docRef, {
      ...sanitizedPayload,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, op, path);
    }
    throw err;
  }
}

/**
 * Syncs Profile & Paper Trading stats to `/leaderboard/{uid}`.
 * On create: initializes Trading PvP fields to official starting defaults (`1000`, `day_trader`, 0 games).
 * On update (Rule A): preserves existing cloud `trading*` + `lastTradingTicketId` fields strictly immutable.
 */
export async function syncLeaderboardEntry(
  uid: string,
  entry: LeaderboardEntryInput
): Promise<void> {
  const path = `${LEADERBOARD_COLLECTION}/${uid}`;
  const docRef = doc(db, LEADERBOARD_COLLECTION, uid);

  const paperWins = clampNumber(entry.paperWins, 0, 100000);
  const paperLosses = clampNumber(entry.paperLosses, 0, 100000);
  const paperGames = Math.min(
    100000,
    Math.max(clampNumber(entry.paperGames, 0, 100000), paperWins + paperLosses)
  );
  const paperStreak = clampNumber(
    entry.paperStreak,
    Math.max(-1000, -paperLosses),
    Math.min(1000, paperWins)
  );
  const traderHandle = sanitizeTraderHandle(entry.traderHandle);

  let op: OperationType = OperationType.WRITE;
  try {
    const existing = await getDoc(docRef);
    if (!existing.exists()) {
      op = OperationType.CREATE;
      const initPaperShares = clampNumber(entry.paperShares, 0, 3000);
      const initPaperGames = Math.min(10000, paperGames);
      const initPaperWins = Math.min(initPaperGames, paperWins);
      const initPaperLosses = Math.min(initPaperGames - initPaperWins, paperLosses);
      const initPaperStreak = clampNumber(
        paperStreak,
        Math.max(-1000, -initPaperLosses),
        Math.min(1000, initPaperWins)
      );
      const totalMatches = Math.min(
        200000,
        Math.max(clampNumber(entry.totalMatches, 0, 200000), initPaperGames)
      );

      await setDoc(docRef, {
        uid,
        traderHandle,
        paperShares: initPaperShares,
        paperTierId: getTierForShares(initPaperShares).id,
        paperWins: initPaperWins,
        paperLosses: initPaperLosses,
        paperGames: initPaperGames,
        paperStreak: initPaperStreak,
        tradingShares: 1000,
        tradingTierId: 'day_trader' as RankTierId,
        tradingInPlacement: true,
        tradingWins: 0,
        tradingLosses: 0,
        tradingGames: 0,
        tradingStreak: 0,
        favoriteGoddess: entry.favoriteGoddess,
        totalMatches,
        lastTradingTicketId: '',
        updatedAt: serverTimestamp(),
      });
      return;
    }

    op = OperationType.UPDATE;
    const prev = existing.data();
    const prevPaperGames = typeof prev.paperGames === 'number' ? prev.paperGames : 0;
    const prevPaperShares = typeof prev.paperShares === 'number' ? prev.paperShares : 900;
    const prevPaperWins = typeof prev.paperWins === 'number' ? prev.paperWins : 0;
    const prevPaperLosses = typeof prev.paperLosses === 'number' ? prev.paperLosses : 0;
    const prevPaperStreak = typeof prev.paperStreak === 'number' ? prev.paperStreak : 0;
    const prevTradingGames = typeof prev.tradingGames === 'number' ? prev.tradingGames : 0;
    const prevTotalMatches = typeof prev.totalMatches === 'number' ? prev.totalMatches : 0;

    const nextPaperWins = Math.max(prevPaperWins, paperWins);
    const nextPaperLosses = Math.max(prevPaperLosses, paperLosses);
    const minNextPaperGames =
      prevPaperGames + (nextPaperWins - prevPaperWins) + (nextPaperLosses - prevPaperLosses);
    const nextPaperGames = Math.min(
      100000,
      Math.max(paperGames, minNextPaperGames)
    );
    const deltaPaperGames = nextPaperGames - prevPaperGames;
    const deltaPaperWins = nextPaperWins - prevPaperWins;

    let nextPaperShares = prevPaperShares;
    let nextPaperStreak = prevPaperStreak;
    if (deltaPaperGames > 0) {
      const maxGainDelta = deltaPaperWins * (isUtcNewYears2xWindow() ? 64 : 32);
      const maxLossDelta = deltaPaperGames * 32;
      nextPaperShares = clampNumber(
        entry.paperShares,
        Math.max(0, prevPaperShares - maxLossDelta),
        Math.min(10000, prevPaperShares + maxGainDelta)
      );
      nextPaperStreak = clampNumber(
        entry.paperStreak,
        Math.max(-1000, -nextPaperLosses),
        Math.min(1000, nextPaperWins)
      );
    }

    const nextTotalMatches = Math.min(
      200000,
      Math.max(
        clampNumber(entry.totalMatches, 0, 200000),
        prevTotalMatches,
        nextPaperGames + prevTradingGames
      )
    );

    await updateDoc(docRef, {
      traderHandle,
      paperShares: nextPaperShares,
      paperTierId: getTierForShares(nextPaperShares).id,
      paperWins: nextPaperWins,
      paperLosses: nextPaperLosses,
      paperGames: nextPaperGames,
      paperStreak: nextPaperStreak,
      favoriteGoddess: entry.favoriteGoddess,
      totalMatches: nextTotalMatches,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, op, path);
    }
    throw err;
  }
}

/**
 * Atomically marks a completed `/ranked_queue/{ticketId}` as claimed for `role`
 * and updates the player's Live Trading PvP stats on `/leaderboard/{uid}` (Rule B).
 *
 * Reads `/leaderboard/{uid}` (creating it if missing) and `/ranked_queue/{ticketId}`
 * first so all deltas (`tradingGames = prev + 1`, `tradingWins/Losses/Streak/Shares`,
 * `totalMatches = prev + 1`) strictly satisfy `firestore.rules` Rule B.
 */
export async function claimTradingLeaderboardUpdate(
  params: ClaimTradingLeaderboardParams
): Promise<boolean> {
  const { uid, ticketId, role, entryInput } = params;
  const leaderboardPath = `${LEADERBOARD_COLLECTION}/${uid}`;
  const leaderboardRef = doc(db, LEADERBOARD_COLLECTION, uid);
  const ticketRef = doc(db, 'ranked_queue', ticketId);

  try {
    const ticketSnap = await getDoc(ticketRef);
    if (!ticketSnap.exists()) return false;
    const ticketData = ticketSnap.data();
    if (ticketData.status !== 'completed') return false;

    const alreadyClaimed =
      role === 'host'
        ? Boolean(ticketData.hostTradingClaimed)
        : Boolean(ticketData.guestTradingClaimed);
    if (alreadyClaimed) return true;

    const winnerUid = typeof ticketData.winnerUid === 'string' ? ticketData.winnerUid : '';
    const isWin = winnerUid === uid;
    const isLoss = winnerUid !== '' && winnerUid !== uid;
    if (!isWin && !isLoss) return false;

    let lbSnap = await getDoc(leaderboardRef);
    if (!lbSnap.exists()) {
      await syncLeaderboardEntry(uid, entryInput);
      lbSnap = await getDoc(leaderboardRef);
      if (!lbSnap.exists()) return false;
    }

    const prev = lbSnap.data();
    const prevTradingGames = typeof prev.tradingGames === 'number' ? prev.tradingGames : 0;
    const prevTradingWins = typeof prev.tradingWins === 'number' ? prev.tradingWins : 0;
    const prevTradingLosses = typeof prev.tradingLosses === 'number' ? prev.tradingLosses : 0;
    const prevTradingShares = typeof prev.tradingShares === 'number' ? prev.tradingShares : 1000;
    const prevTradingStreak = typeof prev.tradingStreak === 'number' ? prev.tradingStreak : 0;
    const prevTotalMatches = typeof prev.totalMatches === 'number' ? prev.totalMatches : 0;

    const tradingGames = Math.min(100000, prevTradingGames + 1);
    const tradingWins = isWin ? Math.min(100000, prevTradingWins + 1) : prevTradingWins;
    const tradingLosses = isLoss ? Math.min(100000, prevTradingLosses + 1) : prevTradingLosses;
    const tradingStreak = isWin
      ? prevTradingStreak > 0
        ? Math.min(1000, prevTradingStreak + 1)
        : 1
      : prevTradingStreak < 0
      ? Math.max(-1000, prevTradingStreak - 1)
      : -1;

    const ticketMapId = typeof ticketData.mapId === 'string' ? ticketData.mapId : '';
    const maxWinGain =
      ticketMapId === 'medium_new_years_2027' && isUtcNewYears2xWindow() ? 80 : 40;
    const tradingShares = isWin
      ? clampNumber(
          entryInput.tradingShares,
          prevTradingShares,
          Math.min(10000, prevTradingShares + maxWinGain)
        )
      : clampNumber(
          entryInput.tradingShares,
          Math.max(0, prevTradingShares - 40),
          prevTradingShares
        );

    const totalMatches = Math.min(200000, prevTotalMatches + 1);

    const batch = writeBatch(db);
    if (role === 'host') {
      batch.update(ticketRef, {
        hostTradingClaimed: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(ticketRef, {
        guestTradingClaimed: true,
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(leaderboardRef, {
      traderHandle: sanitizeTraderHandle(entryInput.traderHandle),
      tradingShares,
      tradingTierId: getTierForShares(tradingShares).id,
      tradingInPlacement: tradingGames < 5,
      tradingWins,
      tradingLosses,
      tradingGames,
      tradingStreak,
      favoriteGoddess: entryInput.favoriteGoddess,
      totalMatches,
      lastTradingTicketId: ticketId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return true;
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, leaderboardPath);
    }
    throw err;
  }
}

export async function fetchTopLeaderboard(
  track: 'paper' | 'trading',
  maxCount = 50
): Promise<LeaderboardEntry[]> {
  const clampedLimit = Math.max(1, Math.min(50, Math.round(maxCount)));
  const orderField = track === 'paper' ? 'paperShares' : 'tradingShares';
  const path = LEADERBOARD_COLLECTION;

  try {
    const q = query(
      collection(db, LEADERBOARD_COLLECTION),
      orderBy(orderField, 'desc'),
      limit(clampedLimit)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: typeof data.uid === 'string' ? data.uid : d.id,
        traderHandle: sanitizeTraderHandle(
          typeof data.traderHandle === 'string' ? data.traderHandle : 'Trader'
        ),
        paperShares: typeof data.paperShares === 'number' ? data.paperShares : 900,
        paperTierId: (data.paperTierId as RankTierId) ?? 'retail',
        paperWins: typeof data.paperWins === 'number' ? data.paperWins : 0,
        paperLosses: typeof data.paperLosses === 'number' ? data.paperLosses : 0,
        paperGames: typeof data.paperGames === 'number' ? data.paperGames : 0,
        paperStreak: typeof data.paperStreak === 'number' ? data.paperStreak : 0,
        tradingShares: typeof data.tradingShares === 'number' ? data.tradingShares : 1000,
        tradingTierId: (data.tradingTierId as RankTierId) ?? 'day_trader',
        tradingInPlacement: Boolean(data.tradingInPlacement),
        tradingWins: typeof data.tradingWins === 'number' ? data.tradingWins : 0,
        tradingLosses: typeof data.tradingLosses === 'number' ? data.tradingLosses : 0,
        tradingGames: typeof data.tradingGames === 'number' ? data.tradingGames : 0,
        tradingStreak: typeof data.tradingStreak === 'number' ? data.tradingStreak : 0,
        favoriteGoddess: (data.favoriteGoddess as Faction | '') ?? '',
        totalMatches: typeof data.totalMatches === 'number' ? data.totalMatches : 0,
        lastTradingTicketId:
          typeof data.lastTradingTicketId === 'string' ? data.lastTradingTicketId : '',
        updatedAt: (data.updatedAt as Timestamp | undefined) ?? null,
      };
    });
  } catch (err) {
    if (isFirestorePermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}
