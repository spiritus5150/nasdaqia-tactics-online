/**
 * Nasdaqia Tactics Online v1.14.0 — Typed Client Wrapper for Ranked Firebase Kit v1.0
 *
 * Wraps the server-authoritative Cloud Functions v2 callables (`startRankedSkirmish`,
 * `completeRankedSkirmish`, `finalizeRankedOnlineMatch`, `getActiveMarketEvent`) and
 * Firestore `config/events` + `leaderboards/{board}/entries` reads with graceful
 * fallback when running on Starter Tier (where Cloud Functions v2 are not deployed yet).
 */

import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { httpsCallable, type Functions } from 'firebase/functions';
import {
  DEFAULT_NEW_YEARS_2027_EVENT,
  isNewYearsSeason,
  type SeasonalEventConfig,
} from '../core/seasonal';
import { db as defaultDb, functions as defaultFunctions } from './client';

export const LEADERBOARD_PATHS = Object.freeze({
  paper_trading: 'leaderboards/paper_trading/entries',
  trading_rank: 'leaderboards/trading_rank/entries',
});

export type RankedLeaderboardBoard = keyof typeof LEADERBOARD_PATHS;

export interface StartRankedSkirmishResult {
  sessionId: string;
  mode: 'ranked' | 'casual';
  aiDifficulty: string;
  mapId: string;
  status: string;
  serverNowIso?: string;
  activeEvent?: SeasonalEventConfig | null;
}

export interface CompleteRankedSkirmishResult {
  sessionId: string;
  mode: 'ranked' | 'casual';
  outcome: 'win' | 'loss';
  paperTradingShares: number;
  paperTradingTier: string;
  paperTradingTierLabel: string;
  sharesDelta: number;
  baseSharesDelta: number;
  eventMultiplier: number;
  eventBonusApplied: boolean;
  appliedEvent: SeasonalEventConfig | null;
  wins: number;
  losses: number;
  streak: number;
}

export interface RankedLeaderboardEntry {
  position: number;
  id: string;
  uid?: string;
  handle?: string;
  favoriteFaction?: string | null;
  avatarUrl?: string | null;
  shares?: number;
  tier?: string;
  tierLabel?: string;
  wins?: number;
  losses?: number;
  streak?: number;
}

function parseActiveEventFromConfigDoc(
  raw: Record<string, unknown> | undefined,
  nowMs = Date.now()
): SeasonalEventConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = Array.isArray(raw.events)
    ? raw.events
    : Array.isArray(raw.seasonalEvents)
      ? raw.seasonalEvents
      : raw.id && raw.startsAtIso && raw.endsAtIso
        ? [raw]
        : [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const ev = item as Record<string, unknown>;
    if (ev.active === false) continue;
    const startsAtIso = typeof ev.startsAtIso === 'string' ? ev.startsAtIso : '';
    const endsAtIso = typeof ev.endsAtIso === 'string' ? ev.endsAtIso : '';
    const startMs = Date.parse(startsAtIso);
    const endMs = Date.parse(endsAtIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
    if (nowMs >= startMs && nowMs <= endMs) {
      return {
        id: String(ev.id ?? 'seasonal_event'),
        name: String(ev.name ?? ev.id ?? 'Seasonal 2× Shares'),
        active: true,
        startsAtIso,
        endsAtIso,
        mapIds: Array.isArray(ev.mapIds) ? ev.mapIds.map((m) => String(m)) : [],
        sharesMultiplier: Number(ev.sharesMultiplier) || 1.0,
        winsOnly: ev.winsOnly !== false,
        appliesTo: Array.isArray(ev.appliesTo)
          ? (ev.appliesTo.filter(
              (t): t is 'paper_trading' | 'trading_rank' =>
                t === 'paper_trading' || t === 'trading_rank'
            ) as Array<'paper_trading' | 'trading_rank'>)
          : ['paper_trading', 'trading_rank'],
      };
    }
  }
  return null;
}

/**
 * Reads `config/events` directly from Firestore (zero Cloud Functions dependency on Starter Tier),
 * falling back cleanly to `DEFAULT_NEW_YEARS_2027_EVENT` during the Dec 31 – Jan 1 window.
 */
export async function fetchActiveSeasonalEvent(
  firestore: Firestore = defaultDb,
  nowMs = Date.now()
): Promise<SeasonalEventConfig | null> {
  try {
    const snap = await getDoc(doc(firestore, 'config', 'events'));
    if (snap.exists()) {
      const parsed = parseActiveEventFromConfigDoc(
        snap.data() as Record<string, unknown>,
        nowMs
      );
      if (parsed) return parsed;
    }
  } catch {
    // Non-fatal: offline or unseeded `config/events`; fall back to local seasonal window
  }
  return isNewYearsSeason(nowMs) ? DEFAULT_NEW_YEARS_2027_EVENT : null;
}

export function createRankedClient(params?: { functions?: Functions; db?: Firestore }) {
  const fns = params?.functions ?? defaultFunctions;
  const firestore = params?.db ?? defaultDb;

  const callStartSkirmish = httpsCallable<
    { aiDifficulty?: string; mapId: string; mode?: 'ranked' | 'casual'; faction?: string | null },
    StartRankedSkirmishResult
  >(fns, 'startRankedSkirmish');

  const callCompleteSkirmish = httpsCallable<
    { sessionId: string; outcome: 'win' | 'loss'; turnsPlayed?: number },
    CompleteRankedSkirmishResult
  >(fns, 'completeRankedSkirmish');

  const callFinalizeOnline = httpsCallable<
    { matchId: string; winnerUid: string; playlist: string; mapId?: string },
    Record<string, unknown>
  >(fns, 'finalizeRankedOnlineMatch');

  const callGetActiveEvent = httpsCallable<
    void,
    { activeEvent: SeasonalEventConfig | null; serverNowIso: string | null }
  >(fns, 'getActiveMarketEvent');

  async function startRankedSkirmish(opts: {
    aiDifficulty?: string;
    mapId: string;
    mode?: 'ranked' | 'casual';
    faction?: string | null;
  }): Promise<StartRankedSkirmishResult> {
    const res = await callStartSkirmish({
      aiDifficulty: opts.aiDifficulty ?? 'medium',
      mapId: opts.mapId,
      mode: opts.mode ?? 'ranked',
      faction: opts.faction ?? null,
    });
    return res.data;
  }

  async function completeRankedSkirmish(opts: {
    sessionId: string;
    outcome: 'win' | 'loss';
    turnsPlayed?: number | null;
  }): Promise<CompleteRankedSkirmishResult> {
    const payload: { sessionId: string; outcome: 'win' | 'loss'; turnsPlayed?: number } = {
      sessionId: opts.sessionId,
      outcome: opts.outcome,
    };
    if (typeof opts.turnsPlayed === 'number') {
      payload.turnsPlayed = opts.turnsPlayed;
    }
    const res = await callCompleteSkirmish(payload);
    return res.data;
  }

  async function finalizeRankedOnlineMatch(opts: {
    matchId: string;
    winnerUid: string;
    playlist: string;
    mapId?: string | null;
  }): Promise<Record<string, unknown>> {
    const payload: { matchId: string; winnerUid: string; playlist: string; mapId?: string } = {
      matchId: opts.matchId,
      winnerUid: opts.winnerUid,
      playlist: opts.playlist,
    };
    if (opts.mapId) payload.mapId = opts.mapId;
    const res = await callFinalizeOnline(payload);
    return res.data;
  }

  async function getRankAndEventStatus(uid?: string | null) {
    const [userSnap, eventRes] = await Promise.all([
      uid ? getDoc(doc(firestore, 'users', uid)).catch(() => null) : Promise.resolve(null),
      callGetActiveEvent().catch(async () => ({
        data: {
          activeEvent: await fetchActiveSeasonalEvent(firestore),
          serverNowIso: null,
        },
      })),
    ]);

    const u = userSnap && userSnap.exists() ? (userSnap.data() as Record<string, unknown>) : {};
    return {
      paperTrading: {
        shares: Number(u.paperTradingShares ?? u.paperRating ?? 0),
        tier: String(u.paperTradingTier ?? u.paperRank ?? 'retail_intern'),
        wins: Number(u.paperTradingWins ?? u.paperWins ?? 0),
        losses: Number(u.paperTradingLosses ?? u.paperLosses ?? 0),
        streak: Number(u.paperTradingStreak ?? 0),
        bestStreak: Number(u.paperTradingBestStreak ?? 0),
      },
      tradingRank: {
        shares: Number(u.tradingShares ?? u.tradingRating ?? 0),
        tier: String(u.tradingTier ?? u.tradingRank ?? 'retail_intern'),
        wins: Number(u.tradingWins ?? 0),
        losses: Number(u.tradingLosses ?? 0),
        streak: Number(u.tradingStreak ?? 0),
        bestStreak: Number(u.tradingBestStreak ?? 0),
        playlists: (u.tradingPlaylists as Record<string, unknown>) ?? {},
      },
      activeEvent: eventRes.data?.activeEvent ?? null,
      serverNowIso: eventRes.data?.serverNowIso ?? null,
    };
  }

  function subscribeLeaderboard(opts: {
    board?: RankedLeaderboardBoard;
    topN?: number;
    onData: (entries: RankedLeaderboardEntry[]) => void;
    onError?: (err: Error) => void;
  }): Unsubscribe {
    const path = LEADERBOARD_PATHS[opts.board ?? 'trading_rank'] ?? LEADERBOARD_PATHS.trading_rank;
    const q = query(collection(firestore, path), orderBy('shares', 'desc'), limit(opts.topN ?? 25));
    return onSnapshot(
      q,
      (snap) => {
        const entries: RankedLeaderboardEntry[] = snap.docs.map((d, index) => ({
          position: index + 1,
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        }));
        opts.onData(entries);
      },
      opts.onError
    );
  }

  return {
    startRankedSkirmish,
    completeRankedSkirmish,
    finalizeRankedOnlineMatch,
    getRankAndEventStatus,
    subscribeLeaderboard,
  };
}

export const rankedClient = createRankedClient();
