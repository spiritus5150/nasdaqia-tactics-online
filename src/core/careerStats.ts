/**
 * Nasdaqia Tactics Online v1.8 — Career Stats Engine, Cloud Merge & Trader Handle Validation
 *
 * Pure, storage-safe utilities for:
 * - Per-Goddess career stats and recent match history (max 15)
 * - Deterministic cloud/local merge for career stats, dual rank states, and saved armies
 * - Trader handle sanitization & validation (aligned with Firestore security rules)
 */

import { FACTION_LIST, type Faction } from './types';
import { getTierForShares, type PlayerRankState, type SeasonArchiveEntry } from './rankingEngine';

export const CAREER_STATS_STORAGE_KEY = 'nasdaqia_tactics_career_stats_v1';
export const MAX_RECENT_MATCHES = 15;
export const MAX_MERGED_SAVED_ARMIES = 20;

export const TRADER_HANDLE_MIN_LEN = 2;
export const TRADER_HANDLE_MAX_LEN = 24;
export const TRADER_HANDLE_REGEX = /^[A-Za-z0-9 _.-]+$/;

export type CareerMatchResult = 'win' | 'loss' | 'draw';

export interface GoddessCareerStat {
  matches: number;
  wins: number;
  losses: number;
  damageDealt: number;
  hyperscales: number;
}

export interface RecentMatchRecord {
  matchId: string;
  mode: string;
  faction: Faction;
  opponentFaction: Faction;
  result: CareerMatchResult;
  rounds: number;
  damageDealt: number;
  exchangesCaptured: number;
  playedAtIso: string;
}

export interface PlayerCareerStats {
  version: '1.0.0';
  totalMatches: number;
  wins: number;
  losses: number;
  totalDamageDealt: number;
  totalExchangesCaptured: number;
  totalHyperscales: number;
  goddessStats: Record<Faction, GoddessCareerStat>;
  recentMatches: RecentMatchRecord[];
}

export interface RecordCareerMatchInput {
  matchId?: string;
  mode: string;
  faction: Faction;
  opponentFaction: Faction;
  result: CareerMatchResult;
  rounds: number;
  damageDealt: number;
  exchangesCaptured: number;
  hyperscales?: number;
  playedAtIso?: string;
}

export interface SavedArmyMergeItem {
  id: string;
  updatedAtIso: string;
}

function clampNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function isFaction(value: unknown): value is Faction {
  return typeof value === 'string' && (FACTION_LIST as readonly string[]).includes(value);
}

function isCareerMatchResult(value: unknown): value is CareerMatchResult {
  return value === 'win' || value === 'loss' || value === 'draw';
}

export function createEmptyGoddessStat(): GoddessCareerStat {
  return {
    matches: 0,
    wins: 0,
    losses: 0,
    damageDealt: 0,
    hyperscales: 0,
  };
}

export function createEmptyCareerStats(): PlayerCareerStats {
  const goddessStats = {} as Record<Faction, GoddessCareerStat>;
  for (const faction of FACTION_LIST) {
    goddessStats[faction] = createEmptyGoddessStat();
  }
  return {
    version: '1.0.0',
    totalMatches: 0,
    wins: 0,
    losses: 0,
    totalDamageDealt: 0,
    totalExchangesCaptured: 0,
    totalHyperscales: 0,
    goddessStats,
    recentMatches: [],
  };
}

function normalizeRecentMatch(raw: unknown): RecentMatchRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<RecentMatchRecord>;
  if (typeof r.matchId !== 'string' || !r.matchId.trim()) return null;
  if (typeof r.mode !== 'string' || !r.mode.trim()) return null;
  if (!isFaction(r.faction) || !isFaction(r.opponentFaction)) return null;
  if (!isCareerMatchResult(r.result)) return null;
  return {
    matchId: r.matchId.trim(),
    mode: r.mode.trim(),
    faction: r.faction,
    opponentFaction: r.opponentFaction,
    result: r.result,
    rounds: clampNonNegativeInt(r.rounds),
    damageDealt: clampNonNegativeInt(r.damageDealt),
    exchangesCaptured: clampNonNegativeInt(r.exchangesCaptured),
    playedAtIso: typeof r.playedAtIso === 'string' && r.playedAtIso ? r.playedAtIso : new Date(0).toISOString(),
  };
}

export function normalizeCareerStats(raw: unknown): PlayerCareerStats {
  const base = createEmptyCareerStats();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<PlayerCareerStats>;

  const rawGoddess = (obj.goddessStats && typeof obj.goddessStats === 'object'
    ? obj.goddessStats
    : {}) as Partial<Record<Faction, Partial<GoddessCareerStat>>>;

  for (const faction of FACTION_LIST) {
    const g = rawGoddess[faction];
    if (g && typeof g === 'object') {
      base.goddessStats[faction] = {
        matches: clampNonNegativeInt(g.matches),
        wins: clampNonNegativeInt(g.wins),
        losses: clampNonNegativeInt(g.losses),
        damageDealt: clampNonNegativeInt(g.damageDealt),
        hyperscales: clampNonNegativeInt(g.hyperscales),
      };
    }
  }

  const recent: RecentMatchRecord[] = [];
  if (Array.isArray(obj.recentMatches)) {
    const seen = new Set<string>();
    for (const item of obj.recentMatches) {
      const normalized = normalizeRecentMatch(item);
      if (normalized && !seen.has(normalized.matchId)) {
        seen.add(normalized.matchId);
        recent.push(normalized);
        if (recent.length >= MAX_RECENT_MATCHES) break;
      }
    }
  }

  return {
    version: '1.0.0',
    totalMatches: clampNonNegativeInt(obj.totalMatches),
    wins: clampNonNegativeInt(obj.wins),
    losses: clampNonNegativeInt(obj.losses),
    totalDamageDealt: clampNonNegativeInt(obj.totalDamageDealt),
    totalExchangesCaptured: clampNonNegativeInt(obj.totalExchangesCaptured),
    totalHyperscales: clampNonNegativeInt(obj.totalHyperscales),
    goddessStats: base.goddessStats,
    recentMatches: recent,
  };
}

export function loadCareerStats(storage?: Pick<Storage, 'getItem'>): PlayerCareerStats {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!target) return createEmptyCareerStats();
  try {
    const raw = target.getItem(CAREER_STATS_STORAGE_KEY);
    if (!raw) return createEmptyCareerStats();
    return normalizeCareerStats(JSON.parse(raw));
  } catch {
    return createEmptyCareerStats();
  }
}

export function saveCareerStats(
  stats: PlayerCareerStats,
  storage?: Pick<Storage, 'setItem'>
): void {
  const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!target) return;
  try {
    const normalized = normalizeCareerStats(stats);
    target.setItem(CAREER_STATS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function recordCareerMatch(
  stats: PlayerCareerStats,
  entry: RecordCareerMatchInput
): PlayerCareerStats {
  const base = normalizeCareerStats(stats);
  const damageDealt = clampNonNegativeInt(entry.damageDealt);
  const exchangesCaptured = clampNonNegativeInt(entry.exchangesCaptured);
  const hyperscales = clampNonNegativeInt(entry.hyperscales ?? 0);
  const rounds = clampNonNegativeInt(entry.rounds);
  const playedAtIso = entry.playedAtIso ?? new Date().toISOString();
  const matchId =
    entry.matchId && entry.matchId.trim()
      ? entry.matchId.trim()
      : `match_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const prevGoddess = base.goddessStats[entry.faction] ?? createEmptyGoddessStat();
  const nextGoddessStats: Record<Faction, GoddessCareerStat> = {
    ...base.goddessStats,
    [entry.faction]: {
      matches: prevGoddess.matches + 1,
      wins: prevGoddess.wins + (entry.result === 'win' ? 1 : 0),
      losses: prevGoddess.losses + (entry.result === 'loss' ? 1 : 0),
      damageDealt: prevGoddess.damageDealt + damageDealt,
      hyperscales: prevGoddess.hyperscales + hyperscales,
    },
  };

  const record: RecentMatchRecord = {
    matchId,
    mode: entry.mode,
    faction: entry.faction,
    opponentFaction: entry.opponentFaction,
    result: entry.result,
    rounds,
    damageDealt,
    exchangesCaptured,
    playedAtIso,
  };

  const nextRecent = [
    record,
    ...base.recentMatches.filter((m) => m.matchId !== matchId),
  ].slice(0, MAX_RECENT_MATCHES);

  return {
    version: '1.0.0',
    totalMatches: base.totalMatches + 1,
    wins: base.wins + (entry.result === 'win' ? 1 : 0),
    losses: base.losses + (entry.result === 'loss' ? 1 : 0),
    totalDamageDealt: base.totalDamageDealt + damageDealt,
    totalExchangesCaptured: base.totalExchangesCaptured + exchangesCaptured,
    totalHyperscales: base.totalHyperscales + hyperscales,
    goddessStats: nextGoddessStats,
    recentMatches: nextRecent,
  };
}

export function getFavoriteGoddess(stats: PlayerCareerStats): Faction | '' {
  let bestFaction: Faction | '' = '';
  let bestMatches = 0;
  let bestWins = -1;
  let bestDamage = -1;

  for (const faction of FACTION_LIST) {
    const stat = stats.goddessStats?.[faction];
    if (!stat || stat.matches <= 0) continue;
    if (
      stat.matches > bestMatches ||
      (stat.matches === bestMatches && stat.wins > bestWins) ||
      (stat.matches === bestMatches && stat.wins === bestWins && stat.damageDealt > bestDamage)
    ) {
      bestFaction = faction;
      bestMatches = stat.matches;
      bestWins = stat.wins;
      bestDamage = stat.damageDealt;
    }
  }

  return bestFaction;
}

function parseIsoMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

export function mergeCareerStats(
  local: PlayerCareerStats,
  cloud: PlayerCareerStats
): PlayerCareerStats {
  const a = normalizeCareerStats(local);
  const b = normalizeCareerStats(cloud);

  const goddessStats = {} as Record<Faction, GoddessCareerStat>;
  let sumMatches = 0;
  let sumWins = 0;
  let sumLosses = 0;
  let sumDamage = 0;
  let sumHyperscales = 0;

  for (const faction of FACTION_LIST) {
    const ga = a.goddessStats[faction];
    const gb = b.goddessStats[faction];
    const wins = Math.max(ga.wins, gb.wins);
    const losses = Math.max(ga.losses, gb.losses);
    const merged: GoddessCareerStat = {
      matches: Math.max(ga.matches, gb.matches, wins + losses),
      wins,
      losses,
      damageDealt: Math.max(ga.damageDealt, gb.damageDealt),
      hyperscales: Math.max(ga.hyperscales, gb.hyperscales),
    };
    goddessStats[faction] = merged;
    sumMatches += merged.matches;
    sumWins += merged.wins;
    sumLosses += merged.losses;
    sumDamage += merged.damageDealt;
    sumHyperscales += merged.hyperscales;
  }

  const byId = new Map<string, RecentMatchRecord>();
  for (const rec of [...a.recentMatches, ...b.recentMatches]) {
    const existing = byId.get(rec.matchId);
    if (!existing || parseIsoMs(rec.playedAtIso) > parseIsoMs(existing.playedAtIso)) {
      byId.set(rec.matchId, rec);
    }
  }

  const recentMatches = Array.from(byId.values())
    .sort((x, y) => {
      const diff = parseIsoMs(y.playedAtIso) - parseIsoMs(x.playedAtIso);
      return diff !== 0 ? diff : y.playedAtIso.localeCompare(x.playedAtIso);
    })
    .slice(0, MAX_RECENT_MATCHES);

  const totalWins = Math.max(a.wins, b.wins, sumWins);
  const totalLosses = Math.max(a.losses, b.losses, sumLosses);

  return {
    version: '1.0.0',
    totalMatches: Math.max(a.totalMatches, b.totalMatches, sumMatches, totalWins + totalLosses),
    wins: totalWins,
    losses: totalLosses,
    totalDamageDealt: Math.max(a.totalDamageDealt, b.totalDamageDealt, sumDamage),
    totalExchangesCaptured: Math.max(a.totalExchangesCaptured, b.totalExchangesCaptured),
    totalHyperscales: Math.max(a.totalHyperscales, b.totalHyperscales, sumHyperscales),
    goddessStats,
    recentMatches,
  };
}

export function mergeRankStates(
  local: PlayerRankState,
  cloud: PlayerRankState
): PlayerRankState {
  const pickPaper =
    cloud.paper.gamesPlayed > local.paper.gamesPlayed ||
    (cloud.paper.gamesPlayed === local.paper.gamesPlayed &&
      cloud.paper.peakShares > local.paper.peakShares)
      ? cloud.paper
      : local.paper;

  const hasLocalSeason = Boolean(local.seasonId);
  const hasCloudSeason = Boolean(cloud.seasonId);
  const seasonCmp =
    hasLocalSeason && hasCloudSeason ? cloud.seasonId.localeCompare(local.seasonId) : 0;
  const seasonId =
    hasLocalSeason && hasCloudSeason
      ? seasonCmp >= 0
        ? cloud.seasonId
        : local.seasonId
      : cloud.seasonId || local.seasonId;

  const seasonById = new Map<string, SeasonArchiveEntry>();
  const upsertArchive = (entry: SeasonArchiveEntry) => {
    if (!entry || !entry.seasonId) return;
    const prev = seasonById.get(entry.seasonId);
    if (
      !prev ||
      entry.gamesPlayed > prev.gamesPlayed ||
      (entry.gamesPlayed === prev.gamesPlayed && entry.peakShares > prev.peakShares)
    ) {
      seasonById.set(entry.seasonId, { ...entry });
    }
  };

  for (const entry of [...(local.seasonHistory ?? []), ...(cloud.seasonHistory ?? [])]) {
    upsertArchive(entry);
  }

  let mergedTrading: PlayerRankState['trading'];
  if (hasLocalSeason && hasCloudSeason && seasonCmp !== 0) {
    // Different seasons: take trading exclusively from the newer season (no cross-season Math.max)
    const newer = seasonCmp > 0 ? cloud : local;
    const older = seasonCmp > 0 ? local : cloud;
    mergedTrading = {
      ...newer.trading,
      recentOpponents: [...(newer.trading.recentOpponents ?? [])],
    };
    // Archive the older season's trading record if not already represented with higher progress
    const olderPeakTier = getTierForShares(older.trading.peakShares);
    upsertArchive({
      seasonId: older.seasonId,
      finalShares: older.trading.shares,
      peakShares: older.trading.peakShares,
      peakTierId: olderPeakTier.id,
      peakTierName: olderPeakTier.name,
      gamesPlayed: older.trading.gamesPlayed,
      wins: older.trading.wins,
      losses: older.trading.losses,
      draws: older.trading.draws,
    });
  } else {
    const pickTrading =
      cloud.trading.gamesPlayed > local.trading.gamesPlayed ||
      (cloud.trading.gamesPlayed === local.trading.gamesPlayed &&
        cloud.trading.peakShares > local.trading.peakShares)
        ? cloud.trading
        : local.trading;
    mergedTrading = {
      ...pickTrading,
      peakShares: Math.max(local.trading.peakShares, cloud.trading.peakShares),
      recentOpponents: [...(pickTrading.recentOpponents ?? [])],
    };
  }

  const seasonHistory = Array.from(seasonById.values()).sort((x, y) =>
    x.seasonId.localeCompare(y.seasonId)
  );

  return {
    version: cloud.version || local.version,
    seasonId,
    paper: {
      ...pickPaper,
      peakShares: Math.max(local.paper.peakShares, cloud.paper.peakShares),
    },
    trading: mergedTrading,
    seasonHistory,
  };
}

export function mergeSavedArmies<T extends SavedArmyMergeItem>(
  local: readonly T[],
  cloud: readonly T[]
): T[] {
  const byId = new Map<string, T>();

  for (const army of [...local, ...cloud]) {
    if (!army || typeof army.id !== 'string' || !army.id) continue;
    const prev = byId.get(army.id);
    if (!prev) {
      byId.set(army.id, army);
      continue;
    }
    const prevMs = parseIsoMs(prev.updatedAtIso);
    const nextMs = parseIsoMs(army.updatedAtIso);
    if (nextMs > prevMs || (nextMs === prevMs && army.updatedAtIso > prev.updatedAtIso)) {
      byId.set(army.id, army);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      const diff = parseIsoMs(b.updatedAtIso) - parseIsoMs(a.updatedAtIso);
      return diff !== 0 ? diff : b.updatedAtIso.localeCompare(a.updatedAtIso);
    })
    .slice(0, MAX_MERGED_SAVED_ARMIES);
}

export function sanitizeTraderHandle(raw: string): string {
  const cleaned = (typeof raw === 'string' ? raw : '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TRADER_HANDLE_MAX_LEN)
    .trim();

  if (cleaned.length < TRADER_HANDLE_MIN_LEN) {
    return 'Trader';
  }
  return cleaned;
}

export function validateTraderHandle(raw: string): {
  ok: boolean;
  handle: string;
  error?: string;
} {
  const trimmed = (typeof raw === 'string' ? raw : '').trim();
  if (trimmed.length < TRADER_HANDLE_MIN_LEN) {
    return {
      ok: false,
      handle: trimmed,
      error: `Trader handle must be at least ${TRADER_HANDLE_MIN_LEN} characters.`,
    };
  }
  if (trimmed.length > TRADER_HANDLE_MAX_LEN) {
    return {
      ok: false,
      handle: trimmed.slice(0, TRADER_HANDLE_MAX_LEN),
      error: `Trader handle must be ${TRADER_HANDLE_MAX_LEN} characters or fewer.`,
    };
  }
  if (!TRADER_HANDLE_REGEX.test(trimmed)) {
    return {
      ok: false,
      handle: trimmed,
      error: 'Trader handle may only contain letters, numbers, spaces, _, ., or -.',
    };
  }
  return { ok: true, handle: trimmed };
}
