/**
 * Nasdaqia Tactics Online — Dual Ranking Engine (v1.1 — Shares System)
 *
 * Canonical TypeScript port of `nasdaqia-tactics-ranking-engine-v1.1.js`:
 * - Paper Trading Rank (`paper`, PvE vs. fixed-Shares AI tiers; localStorage-ready)
 * - Trading Rank (`trading`, PvP vs. players; IPO placements, Turn-3 guardrail,
 *   map-tier weights, 24h repeat-opponent dampening, Quarterly Earnings Seasons)
 *
 * Uses Elo-style expected-outcome math under the hood, branded as "Shares".
 */

import type { MatchTierId } from './types';
import { doesSeasonalEventApply, type SeasonalEventConfig } from './seasonal';

export const RANK_STORAGE_KEY = 'nasdaqia_tactics_shares_rank_v1';
export const STORAGE_KEY = RANK_STORAGE_KEY;

export type RankingTrackId = 'paper' | 'trading';

export type RankTierId =
  | 'retail'
  | 'day_trader'
  | 'analyst'
  | 'associate'
  | 'portfolio_manager'
  | 'hedge_fund'
  | 'market_maker';

export type AiRankOpponentId = 'intern' | 'analyst' | 'quant' | 'grandmaster';

export type MatchResultInput = 'win' | 'draw' | 'loss' | 1 | 0.5 | 0;

export interface RankBadgeTheme {
  background: string;
  border: string;
  text: string;
  accent: string;
  tag: string;
}

export interface PaperTrackConfig {
  id: 'paper';
  label: string;
  shortLabel: string;
  mode: 'pve_ai';
  startingShares: number;
  sharesFloor: number;
  placementMatches: number;
  kFactorPlacement: number;
  kFactorStandard: number;
  badgeTheme: RankBadgeTheme;
}

export interface TradingTrackConfig {
  id: 'trading';
  label: string;
  shortLabel: string;
  mode: 'pvp';
  startingShares: number;
  sharesFloor: number;
  placementMatches: number;
  placementLabel: string;
  kFactorPlacement: number;
  kFactorStandard: number;
  minTurnsForRanked: number;
  officialMapTier: MatchTierId;
  mapTierWeights: Record<string, number>;
  repeatOpponentWindowHours: number;
  repeatOpponentFullMatches: number;
  repeatOpponentDampening: number;
  seasonSoftResetWeight: number;
  badgeTheme: RankBadgeTheme;
}

export interface RankTierDef {
  id: RankTierId;
  name: string;
  minShares: number;
  maxShares: number | null;
  color: string;
  flavor: string;
}

export interface AiRankOpponentDef {
  id: AiRankOpponentId;
  label: string;
  shares: number;
}

export interface RankingConfig {
  version: string;
  unitLabel: string;
  unitSingular: string;
  tracks: {
    paper: PaperTrackConfig;
    trading: TradingTrackConfig;
  };
  tiers: RankTierDef[];
  aiOpponents: Record<AiRankOpponentId, AiRankOpponentDef>;
}

export interface TrackRankState {
  shares: number;
  peakShares: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
}

export interface RecentOpponentEntry {
  opponentId: string;
  timestampMs: number;
}

export interface TradingTrackRankState extends TrackRankState {
  recentOpponents: RecentOpponentEntry[];
}

export interface SeasonArchiveEntry {
  seasonId: string;
  finalShares: number;
  peakShares: number;
  peakTierId: RankTierId;
  peakTierName: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface PlayerRankState {
  version: string;
  seasonId: string;
  paper: TrackRankState;
  trading: TradingTrackRankState;
  seasonHistory: SeasonArchiveEntry[];
}

export interface RankTierProgress {
  currentTier: RankTierDef;
  nextTier: RankTierDef | null;
  sharesToNext: number;
  progressPct: number;
}

export interface RankBadgeMeta {
  trackId: RankingTrackId;
  trackLabel: string;
  shortLabel: string;
  tag: string;
  theme: RankBadgeTheme;
  shares: number;
  sharesFormatted: string;
  peakShares: number;
  tierId: RankTierId;
  tierName: string;
  tierColor: string;
  inPlacement: boolean;
  placementsCompleted: number;
  placementsRequired: number;
  streak: number;
  streakLabel: string | null;
  progress: RankTierProgress;
}

export interface MatchRankSummary {
  track: RankingTrackId;
  counted: boolean;
  reason: string | null;
  opponentId?: string;
  opponentLabel?: string;
  opponentShares: number;
  previousShares: number;
  newShares: number;
  sharesDelta: number;
  sharesDeltaFormatted: string;
  baseSharesDelta?: number;
  eventMultiplier?: number;
  eventBonusApplied?: boolean;
  appliedEventName?: string | null;
  dampened?: boolean;
  promoted: boolean;
  demoted: boolean;
  tier: RankTierDef;
  badge: RankBadgeMeta;
}

export const DEFAULT_RANKING_CONFIG: RankingConfig = {
  version: '1.1.0',
  unitLabel: 'Shares',
  unitSingular: 'Share',
  tracks: {
    paper: {
      id: 'paper',
      label: 'Paper Trading Rank',
      shortLabel: 'PAPER',
      mode: 'pve_ai',
      startingShares: 900,
      sharesFloor: 0,
      placementMatches: 10,
      kFactorPlacement: 32,
      kFactorStandard: 16,
      badgeTheme: {
        background: '#1E293B',
        border: '#64748B',
        text: '#E2E8F0',
        accent: '#94A3B8',
        tag: 'SIM',
      },
    },
    trading: {
      id: 'trading',
      label: 'Trading Rank',
      shortLabel: 'TRADING',
      mode: 'pvp',
      startingShares: 1000,
      sharesFloor: 0,
      placementMatches: 5,
      placementLabel: 'IPO Placement',
      kFactorPlacement: 40,
      kFactorStandard: 24,
      minTurnsForRanked: 3,
      officialMapTier: 'medium_ranked',
      mapTierWeights: {
        small: 0.85,
        medium_ranked: 1.0,
        large: 1.0,
      },
      repeatOpponentWindowHours: 24,
      repeatOpponentFullMatches: 3,
      repeatOpponentDampening: 0.25,
      seasonSoftResetWeight: 0.5,
      badgeTheme: {
        background: '#0B2D52',
        border: '#D4AF37',
        text: '#FFFFFF',
        accent: '#22C55E',
        tag: 'LIVE',
      },
    },
  },
  tiers: [
    { id: 'retail', name: 'Retail', minShares: 0, maxShares: 999, color: '#94A3B8', flavor: 'Starting floor' },
    { id: 'day_trader', name: 'Day Trader', minShares: 1000, maxShares: 1199, color: '#38BDF8', flavor: 'Standard starting PvP stake' },
    { id: 'analyst', name: 'Analyst', minShares: 1200, maxShares: 1399, color: '#34D399', flavor: 'Knows flanks & CP economy' },
    { id: 'associate', name: 'Associate', minShares: 1400, maxShares: 1599, color: '#A78BFA', flavor: 'Consistent tactical play' },
    { id: 'portfolio_manager', name: 'Portfolio Manager', minShares: 1600, maxShares: 1799, color: '#F59E0B', flavor: 'Strong drafting & Hype timing' },
    { id: 'hedge_fund', name: 'Hedge Fund', minShares: 1800, maxShares: 1999, color: '#F43F5E', flavor: 'High-level meta play' },
    { id: 'market_maker', name: 'Market Maker', minShares: 2000, maxShares: null, color: '#D4AF37', flavor: 'Top-tier / Leaderboard elite' },
  ],
  aiOpponents: {
    intern: { id: 'intern', label: 'Intern AI', shares: 900 },
    analyst: { id: 'analyst', label: 'Analyst AI', shares: 1200 },
    quant: { id: 'quant', label: 'Quant AI', shares: 1550 },
    grandmaster: { id: 'grandmaster', label: 'Grandmaster AI', shares: 1900 },
  },
};

function cloneRankState(state: PlayerRankState): PlayerRankState {
  if (typeof structuredClone === 'function') {
    return structuredClone(state);
  }
  return JSON.parse(JSON.stringify(state)) as PlayerRankState;
}

/**
 * Map UI/AI engine difficulty IDs to canonical v1.1 AI rank opponents.
 */
export function aiDifficultyToRankOpponent(
  difficulty: 'easy' | 'standard' | 'quant_pro' | 'grandmaster'
): AiRankOpponentId {
  switch (difficulty) {
    case 'easy':
      return 'intern';
    case 'standard':
      return 'analyst';
    case 'quant_pro':
      return 'quant';
    case 'grandmaster':
      return 'grandmaster';
  }
}

/**
 * Format a Shares count for UI display (e.g. "1,240 Shares").
 */
export function formatShares(shares: number, config: RankingConfig = DEFAULT_RANKING_CONFIG): string {
  const n = Math.round(shares);
  const label = Math.abs(n) === 1 ? config.unitSingular : config.unitLabel;
  return `${n.toLocaleString('en-US')} ${label}`;
}

/**
 * Format a Shares delta for post-match banners (e.g. "+24 Shares", "-12 Shares", "0 Shares").
 */
export function formatSharesDelta(delta: number, config: RankingConfig = DEFAULT_RANKING_CONFIG): string {
  const n = Math.round(delta);
  const sign = n > 0 ? '+' : '';
  const label = Math.abs(n) === 1 ? config.unitSingular : config.unitLabel;
  return `${sign}${n.toLocaleString('en-US')} ${label}`;
}

/**
 * Normalize match outcome to numeric score: win = 1, draw = 0.5, loss = 0.
 */
export function resultToScore(result: MatchResultInput): number {
  if (result === 'win' || result === 1) return 1;
  if (result === 'draw' || result === 0.5) return 0.5;
  if (result === 'loss' || result === 0) return 0;
  throw new Error(`Invalid match result: ${String(result)}. Expected "win", "draw", or "loss".`);
}

/**
 * Expected win probability given player Shares vs. opponent Shares.
 */
export function expectedScore(playerShares: number, opponentShares: number): number {
  return 1 / (1 + Math.pow(10, (opponentShares - playerShares) / 400));
}

/**
 * Look up the Wall Street tier for a given Shares balance.
 */
export function getTierForShares(
  shares: number,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): RankTierDef {
  const safeShares = Math.max(0, Math.round(shares));
  const tiers = config.tiers;
  for (let i = tiers.length - 1; i >= 0; i--) {
    if (safeShares >= tiers[i].minShares) {
      return tiers[i];
    }
  }
  return tiers[0];
}

/**
 * Return next tier threshold and progress percentage (0-100) for UI progress bars.
 */
export function getTierProgress(
  shares: number,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): RankTierProgress {
  const safeShares = Math.max(0, Math.round(shares));
  const current = getTierForShares(safeShares, config);
  const idx = config.tiers.findIndex((t) => t.id === current.id);
  const next = idx >= 0 && idx < config.tiers.length - 1 ? config.tiers[idx + 1] : null;

  if (!next) {
    return { currentTier: current, nextTier: null, sharesToNext: 0, progressPct: 100 };
  }

  const span = next.minShares - current.minShares;
  const gained = safeShares - current.minShares;
  return {
    currentTier: current,
    nextTier: next,
    sharesToNext: Math.max(0, next.minShares - safeShares),
    progressPct: Math.max(0, Math.min(100, Math.round((gained / span) * 100))),
  };
}

function formatStreakLabel(streak: number): string | null {
  if (streak >= 3) return `Bull Run (${streak}W)`;
  if (streak <= -3) return `Bear Market (${Math.abs(streak)}L)`;
  return null;
}

/**
 * Build display-ready badge metadata for either "paper" or "trading".
 */
export function getRankBadgeMeta(
  trackState: TrackRankState,
  trackId: RankingTrackId,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): RankBadgeMeta {
  const trackCfg = config.tracks[trackId];
  if (!trackCfg) throw new Error(`Unknown ranking track: ${String(trackId)}`);

  const tier = getTierForShares(trackState.shares, config);
  const progress = getTierProgress(trackState.shares, config);
  const inPlacement =
    trackId === 'trading' && trackState.gamesPlayed < trackCfg.placementMatches;

  return {
    trackId,
    trackLabel: trackCfg.label,
    shortLabel: trackCfg.shortLabel,
    tag: trackCfg.badgeTheme.tag,
    theme: trackCfg.badgeTheme,
    shares: trackState.shares,
    sharesFormatted: formatShares(trackState.shares, config),
    peakShares: trackState.peakShares,
    tierId: tier.id,
    tierName:
      inPlacement && trackCfg.id === 'trading' ? trackCfg.placementLabel : tier.name,
    tierColor: tier.color,
    inPlacement,
    placementsCompleted: Math.min(trackState.gamesPlayed, trackCfg.placementMatches),
    placementsRequired: trackCfg.placementMatches,
    streak: trackState.streak,
    streakLabel: formatStreakLabel(trackState.streak),
    progress,
  };
}

function createTrackState(startingShares: number): TrackRankState {
  return {
    shares: startingShares,
    peakShares: startingShares,
    gamesPlayed: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0,
  };
}

/**
 * Returns e.g. "2026-Q4" based on a Date or timestamp.
 */
export function getCurrentQuarterSeasonId(date: Date | number | string = new Date()): string {
  const d = date instanceof Date ? date : new Date(date);
  const quarter = Math.floor(d.getUTCMonth() / 3) + 1;
  return `${d.getUTCFullYear()}-Q${quarter}`;
}

/**
 * Create a fresh player ranking state containing both Paper Trading and Trading tracks.
 */
export function createPlayerRankState(
  seasonId: string = getCurrentQuarterSeasonId(),
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): PlayerRankState {
  return {
    version: config.version,
    seasonId,
    paper: createTrackState(config.tracks.paper.startingShares),
    trading: {
      ...createTrackState(config.tracks.trading.startingShares),
      recentOpponents: [],
    },
    seasonHistory: [],
  };
}

function updateRecordAndStreak(track: TrackRankState, result: MatchResultInput): void {
  track.gamesPlayed += 1;
  if (result === 'win' || result === 1) {
    track.wins += 1;
    track.streak = track.streak > 0 ? track.streak + 1 : 1;
  } else if (result === 'loss' || result === 0) {
    track.losses += 1;
    track.streak = track.streak < 0 ? track.streak - 1 : -1;
  } else {
    track.draws += 1;
    track.streak = 0;
  }
}

/**
 * Record a completed Paper Trading (vs. AI) match.
 * Automatically prevents low-tier AI farming via Shares-gap scaling.
 */
export function recordPaperMatch(
  state: PlayerRankState,
  match: {
    aiDifficulty?: AiRankOpponentId;
    result: MatchResultInput;
    mapId?: string;
    activeEvent?: SeasonalEventConfig | null;
    now?: number;
  },
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): { state: PlayerRankState; summary: MatchRankSummary } {
  const { aiDifficulty = 'analyst', result, mapId, activeEvent = null, now = Date.now() } = match;
  const ai = config.aiOpponents[aiDifficulty];
  if (!ai) {
    throw new Error(`Unknown AI difficulty: ${String(aiDifficulty)}`);
  }

  const nextState = cloneRankState(state);
  const track = nextState.paper;
  const cfg = config.tracks.paper;

  const score = resultToScore(result);
  const expected = expectedScore(track.shares, ai.shares);
  const k = track.gamesPlayed < cfg.placementMatches ? cfg.kFactorPlacement : cfg.kFactorStandard;

  const previousShares = track.shares;
  const previousTier = getTierForShares(previousShares, config);
  const baseDelta = Math.round(k * (score - expected));
  const isWin = result === 'win' || result === 1;
  const eventApplies =
    isWin &&
    baseDelta > 0 &&
    doesSeasonalEventApply(activeEvent, {
      mapId,
      isWin: true,
      track: 'paper_trading',
      nowMs: now,
    });
  const eventMultiplier = eventApplies && activeEvent ? activeEvent.sharesMultiplier : 1.0;
  const finalDelta = eventApplies ? Math.round(baseDelta * eventMultiplier) : baseDelta;

  track.shares = Math.max(cfg.sharesFloor, previousShares + finalDelta);
  track.peakShares = Math.max(track.peakShares, track.shares);
  updateRecordAndStreak(track, result);

  const newTier = getTierForShares(track.shares, config);
  const sharesDelta = track.shares - previousShares;

  return {
    state: nextState,
    summary: {
      track: 'paper',
      counted: true,
      reason: null,
      opponentLabel: ai.label,
      opponentShares: ai.shares,
      previousShares,
      newShares: track.shares,
      sharesDelta,
      sharesDeltaFormatted: formatSharesDelta(sharesDelta, config),
      baseSharesDelta: baseDelta,
      eventMultiplier,
      eventBonusApplied: eventApplies,
      appliedEventName: eventApplies && activeEvent ? activeEvent.name : null,
      promoted: newTier.minShares > previousTier.minShares,
      demoted: newTier.minShares < previousTier.minShares,
      tier: newTier,
      badge: getRankBadgeMeta(track, 'paper', config),
    },
  };
}

/**
 * Record a Trading Rank (PvP) match with Turn-3 guardrail, map weight,
 * and 24-hour repeat-opponent dampening.
 */
export function recordTradingMatch(
  state: PlayerRankState,
  match: {
    opponentId?: string;
    opponentShares: number;
    result: MatchResultInput;
    turnCount?: number;
    mapTier?: MatchTierId | string;
    mapId?: string;
    activeEvent?: SeasonalEventConfig | null;
    now?: number;
  },
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): { state: PlayerRankState; summary: MatchRankSummary } {
  const {
    opponentId = 'unknown',
    opponentShares,
    result,
    turnCount = 3,
    mapTier = 'medium_ranked',
    mapId,
    activeEvent = null,
    now = Date.now(),
  } = match;

  if (typeof opponentShares !== 'number' || Number.isNaN(opponentShares)) {
    throw new Error('opponentShares must be a valid number.');
  }

  const nextState = cloneRankState(state);
  const track = nextState.trading;
  const cfg = config.tracks.trading;

  // Guardrail 1: Early-turn concede / abort protection
  if (turnCount < cfg.minTurnsForRanked) {
    const tier = getTierForShares(track.shares, config);
    return {
      state: nextState,
      summary: {
        track: 'trading',
        counted: false,
        reason: `Match ended before Turn ${cfg.minTurnsForRanked} minimum for Trading Rank.`,
        opponentId,
        opponentShares,
        previousShares: track.shares,
        newShares: track.shares,
        sharesDelta: 0,
        sharesDeltaFormatted: formatSharesDelta(0, config),
        baseSharesDelta: 0,
        eventMultiplier: 1.0,
        eventBonusApplied: false,
        appliedEventName: null,
        dampened: false,
        promoted: false,
        demoted: false,
        tier,
        badge: getRankBadgeMeta(track, 'trading', config),
      },
    };
  }

  // Guardrail 2: Prune 24h opponent history & check repeat-opponent dampening
  const windowMs = cfg.repeatOpponentWindowHours * 60 * 60 * 1000;
  track.recentOpponents = (track.recentOpponents || []).filter(
    (entry) => now - entry.timestampMs <= windowMs
  );
  const priorMatchesVsOpponent = track.recentOpponents.filter(
    (entry) => entry.opponentId === opponentId
  ).length;
  const dampened = priorMatchesVsOpponent >= cfg.repeatOpponentFullMatches;

  const score = resultToScore(result);
  const expected = expectedScore(track.shares, opponentShares);
  const baseK =
    track.gamesPlayed < cfg.placementMatches ? cfg.kFactorPlacement : cfg.kFactorStandard;
  const mapWeight = cfg.mapTierWeights[mapTier] ?? 1.0;
  const repeatWeight = dampened ? cfg.repeatOpponentDampening : 1.0;
  const effectiveK = baseK * mapWeight * repeatWeight;

  const previousShares = track.shares;
  const previousTier = getTierForShares(previousShares, config);
  const baseDelta = Math.round(effectiveK * (score - expected));
  const isWin = result === 'win' || result === 1;
  const eventApplies =
    isWin &&
    baseDelta > 0 &&
    doesSeasonalEventApply(activeEvent, {
      mapId,
      isWin: true,
      track: 'trading_rank',
      nowMs: now,
    });
  const eventMultiplier = eventApplies && activeEvent ? activeEvent.sharesMultiplier : 1.0;
  const finalDelta = eventApplies ? Math.round(baseDelta * eventMultiplier) : baseDelta;

  track.shares = Math.max(cfg.sharesFloor, previousShares + finalDelta);
  track.peakShares = Math.max(track.peakShares, track.shares);
  updateRecordAndStreak(track, result);
  track.recentOpponents.push({ opponentId, timestampMs: now });

  const newTier = getTierForShares(track.shares, config);
  const sharesDelta = track.shares - previousShares;

  return {
    state: nextState,
    summary: {
      track: 'trading',
      counted: true,
      reason: dampened ? 'Repeat-opponent 24h dampening applied (25% Share gain/loss).' : null,
      opponentId,
      opponentShares,
      previousShares,
      newShares: track.shares,
      sharesDelta,
      sharesDeltaFormatted: formatSharesDelta(sharesDelta, config),
      baseSharesDelta: baseDelta,
      eventMultiplier,
      eventBonusApplied: eventApplies,
      appliedEventName: eventApplies && activeEvent ? activeEvent.name : null,
      dampened,
      promoted: newTier.minShares > previousTier.minShares,
      demoted: newTier.minShares < previousTier.minShares,
      tier: newTier,
      badge: getRankBadgeMeta(track, 'trading', config),
    },
  };
}

/**
 * Quarterly Earnings Season soft-reset for Trading Rank.
 * Archives the finished season's peak tier badge and pulls Shares halfway toward 1,000.
 */
export function applyQuarterlySeasonReset(
  state: PlayerRankState,
  newSeasonId: string,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): PlayerRankState {
  const nextState = cloneRankState(state);
  const cfg = config.tracks.trading;
  const trading = nextState.trading;

  if (nextState.seasonId === newSeasonId) {
    return nextState;
  }

  const peakTier = getTierForShares(trading.peakShares, config);
  nextState.seasonHistory.push({
    seasonId: nextState.seasonId,
    finalShares: trading.shares,
    peakShares: trading.peakShares,
    peakTierId: peakTier.id,
    peakTierName: peakTier.name,
    gamesPlayed: trading.gamesPlayed,
    wins: trading.wins,
    losses: trading.losses,
    draws: trading.draws,
  });

  const anchor = cfg.startingShares;
  const weight = cfg.seasonSoftResetWeight;
  const softResetShares = Math.round(anchor + (trading.shares - anchor) * weight);

  nextState.seasonId = newSeasonId;
  nextState.trading = {
    ...createTrackState(softResetShares),
    recentOpponents: [],
  };

  return nextState;
}

/**
 * Auto-rollover helper: applies Quarterly Earnings Season soft reset if the stored
 * seasonId is behind the current UTC quarter.
 */
export function ensureCurrentQuarterSeason(
  state: PlayerRankState,
  now: Date | number | string = new Date(),
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): { state: PlayerRankState; rolledOver: boolean } {
  const currentSeasonId = getCurrentQuarterSeasonId(now);
  if (!state.seasonId || currentSeasonId.localeCompare(state.seasonId) <= 0) {
    return { state, rolledOver: false };
  }
  return {
    state: applyQuarterlySeasonReset(state, currentSeasonId, config),
    rolledOver: true,
  };
}

/**
 * Browser localStorage persistence helpers (safe no-op if unavailable).
 */
export function loadRankState(
  storage: Pick<Storage, 'getItem'> | null =
    typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : null,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): PlayerRankState {
  try {
    if (!storage) return createPlayerRankState(getCurrentQuarterSeasonId(), config);
    const raw = storage.getItem(RANK_STORAGE_KEY);
    if (!raw) return createPlayerRankState(getCurrentQuarterSeasonId(), config);
    const parsed = JSON.parse(raw) as Partial<PlayerRankState>;
    if (!parsed || !parsed.paper || !parsed.trading) {
      return createPlayerRankState(getCurrentQuarterSeasonId(), config);
    }
    return {
      version: parsed.version ?? config.version,
      seasonId: parsed.seasonId ?? getCurrentQuarterSeasonId(),
      paper: {
        ...createTrackState(config.tracks.paper.startingShares),
        ...parsed.paper,
      },
      trading: {
        ...createTrackState(config.tracks.trading.startingShares),
        ...parsed.trading,
        recentOpponents: Array.isArray(parsed.trading.recentOpponents)
          ? parsed.trading.recentOpponents
          : [],
      },
      seasonHistory: Array.isArray(parsed.seasonHistory) ? parsed.seasonHistory : [],
    };
  } catch {
    return createPlayerRankState(getCurrentQuarterSeasonId(), config);
  }
}

export function saveRankState(
  state: PlayerRankState,
  storage: Pick<Storage, 'setItem'> | null =
    typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : null
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(RANK_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Ranked Playlists (Small-Cap / Mid-Cap / Large-Cap) & Scaled Random AI
// ---------------------------------------------------------------------------

export type RankedPlaylistId = 'small' | 'medium_ranked' | 'large';

export interface RankedPlaylistDef {
  id: RankedPlaylistId;
  name: string;
  cap: string;
  size: string;
  subtitle: string;
  tradingWeightPct: number;
  recommended?: boolean;
}

export const RANKED_PLAYLISTS: readonly RankedPlaylistDef[] = [
  {
    id: 'small',
    name: 'Small-Cap',
    cap: '$24',
    size: '16×16',
    subtitle: '0 Exec · 0 Sig · Fast Tactical',
    tradingWeightPct: 85,
  },
  {
    id: 'medium_ranked',
    name: 'Mid-Cap',
    cap: '$48',
    size: '18×20',
    subtitle: '1 Exec · 1 Sig · Competitive Standard',
    tradingWeightPct: 100,
    recommended: true,
  },
  {
    id: 'large',
    name: 'Large-Cap',
    cap: '$72',
    size: '24×24',
    subtitle: '2 Exec · 1 Sig · Macro Warfare',
    tradingWeightPct: 100,
  },
];

export type EngineAiDifficulty = 'easy' | 'standard' | 'quant_pro' | 'grandmaster';

export interface ScaledAiCandidate {
  opponent: AiRankOpponentDef;
  difficulty: EngineAiDifficulty;
  weight: number;
}

export function rankOpponentToAiDifficulty(oppId: AiRankOpponentId): EngineAiDifficulty {
  switch (oppId) {
    case 'intern':
      return 'easy';
    case 'analyst':
      return 'standard';
    case 'quant':
      return 'quant_pro';
    case 'grandmaster':
      return 'grandmaster';
  }
}

/**
 * Returns the weighted AI opponent bracket scaled to the player's current
 * Paper Trading Shares so Ranked Skirmish ramps naturally as the player climbs.
 */
export function getScaledAiPoolForShares(
  playerShares: number,
  config: RankingConfig = DEFAULT_RANKING_CONFIG
): ScaledAiCandidate[] {
  const opps = config.aiOpponents;
  if (playerShares < 1050) {
    return [
      { opponent: opps.intern, difficulty: rankOpponentToAiDifficulty('intern'), weight: 0.65 },
      { opponent: opps.analyst, difficulty: rankOpponentToAiDifficulty('analyst'), weight: 0.35 },
    ];
  }
  if (playerShares < 1350) {
    return [
      { opponent: opps.intern, difficulty: rankOpponentToAiDifficulty('intern'), weight: 0.2 },
      { opponent: opps.analyst, difficulty: rankOpponentToAiDifficulty('analyst'), weight: 0.55 },
      { opponent: opps.quant, difficulty: rankOpponentToAiDifficulty('quant'), weight: 0.25 },
    ];
  }
  if (playerShares < 1700) {
    return [
      { opponent: opps.analyst, difficulty: rankOpponentToAiDifficulty('analyst'), weight: 0.25 },
      { opponent: opps.quant, difficulty: rankOpponentToAiDifficulty('quant'), weight: 0.55 },
      { opponent: opps.grandmaster, difficulty: rankOpponentToAiDifficulty('grandmaster'), weight: 0.2 },
    ];
  }
  return [
    { opponent: opps.quant, difficulty: rankOpponentToAiDifficulty('quant'), weight: 0.3 },
    { opponent: opps.grandmaster, difficulty: rankOpponentToAiDifficulty('grandmaster'), weight: 0.7 },
  ];
}

export function selectScaledRankedAi(
  playerShares: number,
  config: RankingConfig = DEFAULT_RANKING_CONFIG,
  rand: () => number = Math.random
): { opponent: AiRankOpponentDef; difficulty: EngineAiDifficulty } {
  const pool = getScaledAiPoolForShares(playerShares, config);
  const totalWeight = pool.reduce((sum, item) => sum + item.weight, 0);
  const roll = Math.max(0, Math.min(0.999999999, rand())) * totalWeight;
  let acc = 0;
  for (const item of pool) {
    acc += item.weight;
    if (roll < acc) {
      return { opponent: item.opponent, difficulty: item.difficulty };
    }
  }
  const last = pool[pool.length - 1];
  return { opponent: last.opponent, difficulty: last.difficulty };
}

