/**
 * Nasdaqia Tactics Online — Server-Side Ranked Cloud Functions (v2)
 *
 * Exports:
 *   - startRankedSkirmish       (callable, Auth required)
 *   - completeRankedSkirmish    (callable, Auth required)
 *   - finalizeRankedOnlineMatch (callable, Auth required)
 *   - getActiveMarketEvent      (callable, public/Auth — returns server-verified 2x Shares banner)
 *
 * Zero client-clock trust: all seasonal event checks use server UTC `Date.now()`.
 * All rank, Shares, streak, W/L, and leaderboard updates run inside atomic Firestore transactions.
 */

import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import {
  VALID_PLAYLISTS,
  applySharesDelta,
  calculateSkirmishShares,
  calculateOnlineMatchShares,
  getCurrentlyActiveEvent,
} from './rankConfig.js';

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore(undefined, process.env.NASDAQIA_FIRESTORE_DB || 'nasdaqia-tactics-db');

const REGION = 'us-central1';
const MIN_SKIRMISH_DURATION_MS = Number(process.env.NASDAQIA_MIN_SKIRMISH_MS || 15_000);
const MAX_TURNS_SANITY = 500;

const PAPER_LEADERBOARD_PATH = 'leaderboards/paper_trading/entries';
const TRADING_LEADERBOARD_PATH = 'leaderboards/trading_rank/entries';

function requireAuthUid(request) {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  return uid;
}

function sanitizeString(value, fieldName, maxLen = 64) {
  if (typeof value !== 'string') {
    throw new HttpsError('invalid-argument', `${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) {
    throw new HttpsError('invalid-argument', `${fieldName} must be 1–${maxLen} characters.`);
  }
  return trimmed;
}

function resolveDisplayHandle(userData, fallbackUid) {
  if (userData?.handle && typeof userData.handle === 'string') return userData.handle;
  if (userData?.displayName && typeof userData.displayName === 'string') return userData.displayName;
  return `Trader_${String(fallbackUid).slice(0, 6)}`;
}

async function readEventsConfigTx(tx) {
  const snap = await tx.get(db.doc('config/events'));
  return snap.exists ? snap.data() : null;
}

// ---------------------------------------------------------------------------
// 1. startRankedSkirmish — Issues server-stamped skirmish session doc
// ---------------------------------------------------------------------------
export const startRankedSkirmish = onCall(
  { region: REGION, memory: '256MiB', timeoutSeconds: 15 },
  async (request) => {
    const uid = requireAuthUid(request);
    const data = request.data || {};

    const mode = data.mode === 'casual' ? 'casual' : 'ranked';
    const aiDifficulty = sanitizeString(data.aiDifficulty || 'medium', 'aiDifficulty', 24).toLowerCase();
    const mapId = sanitizeString(data.mapId, 'mapId', 64);
    const faction =
      typeof data.faction === 'string' && data.faction.trim()
        ? data.faction.trim().toLowerCase()
        : null;

    const serverNowMs = Date.now();
    const sessionRef = db.collection('skirmish_sessions').doc();

    const eventsSnap = await db.doc('config/events').get();
    const activeEvent = getCurrentlyActiveEvent(
      eventsSnap.exists ? eventsSnap.data() : null,
      serverNowMs
    );

    await sessionRef.set({
      uid,
      mode,
      aiDifficulty,
      mapId,
      faction,
      status: 'active',
      startedAt: FieldValue.serverTimestamp(),
      startedAtMs: serverNowMs,
      completedAt: null,
      outcome: null,
      sharesDelta: 0,
      eventBonusApplied: false,
      appliedEventId: null,
    });

    return {
      sessionId: sessionRef.id,
      mode,
      aiDifficulty,
      mapId,
      status: 'active',
      serverNowIso: new Date(serverNowMs).toISOString(),
      activeEvent,
    };
  }
);

// ---------------------------------------------------------------------------
// 2. completeRankedSkirmish — Atomically verifies session & updates Paper Trading Rank
// ---------------------------------------------------------------------------
export const completeRankedSkirmish = onCall(
  { region: REGION, memory: '256MiB', timeoutSeconds: 15 },
  async (request) => {
    const uid = requireAuthUid(request);
    const data = request.data || {};

    const sessionId = sanitizeString(data.sessionId, 'sessionId', 128);
    const outcome = data.outcome;
    if (outcome !== 'win' && outcome !== 'loss') {
      throw new HttpsError('invalid-argument', "outcome must be 'win' or 'loss'.");
    }

    const turnsPlayed =
      typeof data.turnsPlayed === 'number' && Number.isFinite(data.turnsPlayed)
        ? Math.floor(data.turnsPlayed)
        : null;
    if (turnsPlayed !== null && (turnsPlayed < 1 || turnsPlayed > MAX_TURNS_SANITY)) {
      throw new HttpsError('invalid-argument', `turnsPlayed must be between 1 and ${MAX_TURNS_SANITY}.`);
    }

    // Explicitly ignore any client-supplied timestamp — use server UTC clock only.
    const serverNowMs = Date.now();
    const sessionRef = db.collection('skirmish_sessions').doc(sessionId);
    const userRef = db.collection('users').doc(uid);
    const leaderboardRef = db.collection(PAPER_LEADERBOARD_PATH).doc(uid);

    const result = await db.runTransaction(async (tx) => {
      const [sessionSnap, userSnap, eventsConfig] = await Promise.all([
        tx.get(sessionRef),
        tx.get(userRef),
        readEventsConfigTx(tx),
      ]);

      if (!sessionSnap.exists) {
        throw new HttpsError('not-found', 'Skirmish session not found.');
      }

      const session = sessionSnap.data();
      if (session.uid !== uid) {
        throw new HttpsError('permission-denied', 'Session belongs to a different player.');
      }

      // Idempotency guard: cannot redeem the same session twice
      if (session.status !== 'active') {
        throw new HttpsError('failed-precondition', 'Skirmish session has already been completed.');
      }

      // Sanity check: prevent instant scripted win redemption on ranked matches
      const elapsedMs = serverNowMs - (Number(session.startedAtMs) || 0);
      if (session.mode === 'ranked' && elapsedMs < MIN_SKIRMISH_DURATION_MS) {
        throw new HttpsError(
          'failed-precondition',
          'Match completed too quickly to qualify for ranked Shares.'
        );
      }

      const isWin = outcome === 'win';
      const userData = userSnap.exists ? userSnap.data() : {};
      const currentShares = Number(userData.paperTradingShares ?? userData.paperRating ?? 0);
      const currentWins = Number(userData.paperTradingWins ?? userData.paperWins ?? 0);
      const currentLosses = Number(userData.paperTradingLosses ?? userData.paperLosses ?? 0);
      const currentStreak = Number(userData.paperTradingStreak ?? 0);
      const currentBestStreak = Number(userData.paperTradingBestStreak ?? 0);

      const calc = calculateSkirmishShares({
        mode: session.mode,
        aiDifficulty: session.aiDifficulty,
        mapId: session.mapId,
        isWin,
        eventsConfig,
        serverNowMs,
      });

      const applied = applySharesDelta(currentShares, calc.finalDelta);
      const nextWins = session.mode === 'ranked' && isWin ? currentWins + 1 : currentWins;
      const nextLosses = session.mode === 'ranked' && !isWin ? currentLosses + 1 : currentLosses;
      const nextStreak =
        session.mode === 'ranked' ? (isWin ? currentStreak + 1 : 0) : currentStreak;
      const nextBestStreak = Math.max(currentBestStreak, nextStreak);

      tx.update(sessionRef, {
        status: 'completed',
        outcome,
        turnsPlayed,
        elapsedMs,
        sharesDelta: applied.delta,
        baseSharesDelta: calc.baseDelta,
        eventMultiplier: calc.multiplier,
        eventBonusApplied: calc.appliedEvent !== null,
        appliedEventId: calc.appliedEvent?.id || null,
        completedAt: FieldValue.serverTimestamp(),
        completedAtMs: serverNowMs,
      });

      if (session.mode === 'ranked') {
        tx.set(
          userRef,
          {
            paperTradingShares: applied.shares,
            paperTradingTier: applied.tier,
            paperTradingWins: nextWins,
            paperTradingLosses: nextLosses,
            paperTradingStreak: nextStreak,
            paperTradingBestStreak: nextBestStreak,
            // Legacy bridge compatibility mirrors
            paperRank: applied.tier,
            paperRating: applied.shares,
            paperWins: nextWins,
            paperLosses: nextLosses,
            lastRankedSkirmishAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        tx.set(
          leaderboardRef,
          {
            uid,
            handle: resolveDisplayHandle(userData, uid),
            favoriteFaction: userData.favoriteFaction || null,
            avatarUrl: userData.avatarUrl || null,
            shares: applied.shares,
            tier: applied.tier,
            tierLabel: applied.tierLabel,
            wins: nextWins,
            losses: nextLosses,
            streak: nextStreak,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      return {
        sessionId,
        mode: session.mode,
        outcome,
        paperTradingShares: applied.shares,
        paperTradingTier: applied.tier,
        paperTradingTierLabel: applied.tierLabel,
        sharesDelta: applied.delta,
        baseSharesDelta: calc.baseDelta,
        eventMultiplier: calc.multiplier,
        eventBonusApplied: calc.appliedEvent !== null,
        appliedEvent: calc.appliedEvent,
        wins: nextWins,
        losses: nextLosses,
        streak: nextStreak,
      };
    });

    return result;
  }
);

// ---------------------------------------------------------------------------
// 3. finalizeRankedOnlineMatch — Validates & atomically settles Trading Rank for both players
// ---------------------------------------------------------------------------
export const finalizeRankedOnlineMatch = onCall(
  { region: REGION, memory: '256MiB', timeoutSeconds: 20 },
  async (request) => {
    const callerUid = requireAuthUid(request);
    const data = request.data || {};

    const matchId = sanitizeString(data.matchId, 'matchId', 128);
    const reportedWinnerUid = sanitizeString(data.winnerUid, 'winnerUid', 128);

    const serverNowMs = Date.now();
    const matchRef = db.collection('matches').doc(matchId);
    const rankedRecordRef = db.collection('ranked_matches').doc(matchId);

    const result = await db.runTransaction(async (tx) => {
      const [matchSnap, existingRankedSnap, eventsConfig] = await Promise.all([
        tx.get(matchRef),
        tx.get(rankedRecordRef),
        readEventsConfigTx(tx),
      ]);

      // Idempotency guard: match already finalized
      if (existingRankedSnap.exists) {
        return {
          status: 'already_finalized',
          matchId,
          record: existingRankedSnap.data(),
        };
      }

      if (!matchSnap.exists) {
        throw new HttpsError('not-found', 'Match document not found.');
      }

      const match = matchSnap.data();
      const player1Uid = match.player1Uid;
      const player2Uid = match.player2Uid;

      if (!player1Uid || !player2Uid || player1Uid === player2Uid) {
        throw new HttpsError(
          'failed-precondition',
          'Ranked online match requires two distinct authenticated players.'
        );
      }

      if (callerUid !== player1Uid && callerUid !== player2Uid) {
        throw new HttpsError('permission-denied', 'Only match participants can finalize a match.');
      }

      if (reportedWinnerUid !== player1Uid && reportedWinnerUid !== player2Uid) {
        throw new HttpsError('invalid-argument', 'winnerUid must match one of the two players.');
      }

      const playlist = String(data.playlist || match.playlist || '').trim().toLowerCase();
      if (!VALID_PLAYLISTS.includes(playlist)) {
        throw new HttpsError(
          'invalid-argument',
          `playlist must be one of: ${VALID_PLAYLISTS.join(', ')}.`
        );
      }

      const mapId = String(match.mapId || data.mapId || 'unknown_map').trim();

      // Agreement check: require either server-authoritative match.winnerUid
      // OR both players independently reporting the exact same winnerUid.
      const authoritativeWinner =
        typeof match.winnerUid === 'string' &&
        (match.winnerUid === player1Uid || match.winnerUid === player2Uid)
          ? match.winnerUid
          : null;

      const reportedOutcomes = { ...(match.reportedOutcomes || {}) };
      reportedOutcomes[callerUid] = reportedWinnerUid;

      let confirmedWinnerUid = authoritativeWinner;
      if (!confirmedWinnerUid) {
        const p1Vote = reportedOutcomes[player1Uid];
        const p2Vote = reportedOutcomes[player2Uid];

        if (!p1Vote || !p2Vote) {
          tx.update(matchRef, { reportedOutcomes });
          return {
            status: 'pending_confirmation',
            matchId,
            reportedBy: callerUid,
            reportedWinnerUid,
          };
        }

        if (p1Vote !== p2Vote) {
          tx.update(matchRef, {
            reportedOutcomes,
            status: 'disputed',
            disputedAt: FieldValue.serverTimestamp(),
          });
          throw new HttpsError(
            'failed-precondition',
            'Players reported conflicting winners. Match flagged for review.'
          );
        }

        confirmedWinnerUid = p1Vote;
      }

      const winnerUid = confirmedWinnerUid;
      const loserUid = winnerUid === player1Uid ? player2Uid : player1Uid;

      const winnerRef = db.collection('users').doc(winnerUid);
      const loserRef = db.collection('users').doc(loserUid);
      const [winnerSnap, loserSnap] = await Promise.all([tx.get(winnerRef), tx.get(loserRef)]);

      const winnerData = winnerSnap.exists ? winnerSnap.data() : {};
      const loserData = loserSnap.exists ? loserSnap.data() : {};

      const winCalc = calculateOnlineMatchShares({
        playlist,
        mapId,
        isWin: true,
        eventsConfig,
        serverNowMs,
      });
      const lossCalc = calculateOnlineMatchShares({
        playlist,
        mapId,
        isWin: false,
        eventsConfig,
        serverNowMs,
      });

      const winnerApplied = applySharesDelta(
        Number(winnerData.tradingShares ?? winnerData.tradingRating ?? 0),
        winCalc.finalDelta
      );
      const loserApplied = applySharesDelta(
        Number(loserData.tradingShares ?? loserData.tradingRating ?? 0),
        lossCalc.finalDelta
      );

      const winnerWins = Number(winnerData.tradingWins ?? 0) + 1;
      const winnerLosses = Number(winnerData.tradingLosses ?? 0);
      const winnerStreak = Number(winnerData.tradingStreak ?? 0) + 1;
      const winnerBestStreak = Math.max(Number(winnerData.tradingBestStreak ?? 0), winnerStreak);
      const winnerPlaylists = { ...(winnerData.tradingPlaylists || {}) };
      winnerPlaylists[playlist] = {
        wins: Number(winnerPlaylists[playlist]?.wins || 0) + 1,
        losses: Number(winnerPlaylists[playlist]?.losses || 0),
      };

      const loserWins = Number(loserData.tradingWins ?? 0);
      const loserLosses = Number(loserData.tradingLosses ?? 0) + 1;
      const loserPlaylists = { ...(loserData.tradingPlaylists || {}) };
      loserPlaylists[playlist] = {
        wins: Number(loserPlaylists[playlist]?.wins || 0),
        losses: Number(loserPlaylists[playlist]?.losses || 0) + 1,
      };

      // Update winner profile
      tx.set(
        winnerRef,
        {
          tradingShares: winnerApplied.shares,
          tradingTier: winnerApplied.tier,
          tradingWins: winnerWins,
          tradingLosses: winnerLosses,
          tradingStreak: winnerStreak,
          tradingBestStreak: winnerBestStreak,
          tradingPlaylists: winnerPlaylists,
          // Legacy bridge compatibility mirrors
          tradingRank: winnerApplied.tier,
          tradingRating: winnerApplied.shares,
          wins: Number(winnerData.wins ?? 0) + 1,
          lastRankedMatchAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Update loser profile
      tx.set(
        loserRef,
        {
          tradingShares: loserApplied.shares,
          tradingTier: loserApplied.tier,
          tradingWins: loserWins,
          tradingLosses: loserLosses,
          tradingStreak: 0,
          tradingPlaylists: loserPlaylists,
          // Legacy bridge compatibility mirrors
          tradingRank: loserApplied.tier,
          tradingRating: loserApplied.shares,
          losses: Number(loserData.losses ?? 0) + 1,
          lastRankedMatchAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Update leaderboard projections
      tx.set(
        db.collection(TRADING_LEADERBOARD_PATH).doc(winnerUid),
        {
          uid: winnerUid,
          handle: resolveDisplayHandle(winnerData, winnerUid),
          favoriteFaction: winnerData.favoriteFaction || null,
          avatarUrl: winnerData.avatarUrl || null,
          shares: winnerApplied.shares,
          tier: winnerApplied.tier,
          tierLabel: winnerApplied.tierLabel,
          wins: winnerWins,
          losses: winnerLosses,
          streak: winnerStreak,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      tx.set(
        db.collection(TRADING_LEADERBOARD_PATH).doc(loserUid),
        {
          uid: loserUid,
          handle: resolveDisplayHandle(loserData, loserUid),
          favoriteFaction: loserData.favoriteFaction || null,
          avatarUrl: loserData.avatarUrl || null,
          shares: loserApplied.shares,
          tier: loserApplied.tier,
          tierLabel: loserApplied.tierLabel,
          wins: loserWins,
          losses: loserLosses,
          streak: 0,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      // Write immutable audit record
      const rankedRecord = {
        matchId,
        playlist,
        mapId,
        player1Uid,
        player2Uid,
        winnerUid,
        loserUid,
        winnerSharesDelta: winnerApplied.delta,
        loserSharesDelta: loserApplied.delta,
        winnerNewShares: winnerApplied.shares,
        loserNewShares: loserApplied.shares,
        winnerTier: winnerApplied.tier,
        loserTier: loserApplied.tier,
        eventBonusApplied: winCalc.appliedEvent !== null,
        appliedEvent: winCalc.appliedEvent,
        finalizedAt: FieldValue.serverTimestamp(),
        finalizedAtMs: serverNowMs,
      };
      tx.set(rankedRecordRef, rankedRecord);

      tx.update(matchRef, {
        reportedOutcomes,
        status: 'completed',
        winnerUid,
        rankedFinalized: true,
        rankedFinalizedAt: FieldValue.serverTimestamp(),
      });

      return {
        status: 'finalized',
        matchId,
        playlist,
        mapId,
        winnerUid,
        loserUid,
        winner: {
          shares: winnerApplied.shares,
          tier: winnerApplied.tier,
          tierLabel: winnerApplied.tierLabel,
          delta: winnerApplied.delta,
          eventBonusApplied: winCalc.appliedEvent !== null,
        },
        loser: {
          shares: loserApplied.shares,
          tier: loserApplied.tier,
          tierLabel: loserApplied.tierLabel,
          delta: loserApplied.delta,
        },
        appliedEvent: winCalc.appliedEvent,
      };
    });

    return result;
  }
);

// ---------------------------------------------------------------------------
// 4. getActiveMarketEvent — Returns server-verified seasonal 2x Shares event status
// ---------------------------------------------------------------------------
export const getActiveMarketEvent = onCall(
  { region: REGION, memory: '256MiB', timeoutSeconds: 10 },
  async () => {
    const serverNowMs = Date.now();
    const snap = await db.doc('config/events').get();
    const activeEvent = getCurrentlyActiveEvent(snap.exists ? snap.data() : null, serverNowMs);
    return {
      serverNowIso: new Date(serverNowMs).toISOString(),
      activeEvent,
    };
  }
);
