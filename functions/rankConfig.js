/**
 * Nasdaqia Tactics Online — Shared Rank Configuration & Event Evaluator
 *
 * Pure, deterministic helpers shared by Cloud Functions v2 and unit tests.
 * Always evaluate seasonal events using a SERVER UTC timestamp (never client clock).
 */

export const VALID_PLAYLISTS = Object.freeze(['small_cap', 'mid_cap', 'large_cap']);
export const VALID_AI_DIFFICULTIES = Object.freeze(['intern', 'analyst', 'associate', 'vp', 'md', 'titan', 'easy', 'medium', 'hard']);

/**
 * Tier thresholds ordered from lowest to highest Shares.
 * Both Paper Trading Rank and Trading Rank share this clean ladder.
 */
export const RANK_TIERS = Object.freeze([
  { id: 'retail_intern', label: 'Retail Intern', minShares: 0 },
  { id: 'desk_analyst', label: 'Desk Analyst', minShares: 250 },
  { id: 'associate_trader', label: 'Associate Trader', minShares: 600 },
  { id: 'vice_president', label: 'Vice President', minShares: 1100 },
  { id: 'managing_director', label: 'Managing Director', minShares: 1800 },
  { id: 'wall_street_titan', label: 'Wall Street Titan', minShares: 2800 },
]);

/**
 * Base Shares awarded/deducted for Ranked Skirmish (Paper Trading Rank) by AI difficulty.
 * Casual skirmishes always earn 0 Shares.
 */
export const SKIRMISH_SHARES_BY_DIFFICULTY = Object.freeze({
  easy: { win: 25, loss: -10 },
  intern: { win: 25, loss: -10 },
  medium: { win: 40, loss: -15 },
  analyst: { win: 40, loss: -15 },
  associate: { win: 55, loss: -18 },
  hard: { win: 65, loss: -20 },
  vp: { win: 65, loss: -20 },
  md: { win: 80, loss: -22 },
  titan: { win: 95, loss: -25 },
});

/**
 * Base Shares awarded/deducted for Ranked Online (Trading Rank) by playlist.
 */
export const ONLINE_SHARES_BY_PLAYLIST = Object.freeze({
  small_cap: { win: 60, loss: -30 },
  mid_cap: { win: 75, loss: -35 },
  large_cap: { win: 90, loss: -40 },
});

/**
 * Default New Year's 2027 seasonal event definition used when seeding `config/events`.
 * Active from 2026-12-31 00:00:00 PT through 2027-01-01 23:59:59 PT.
 */
export const DEFAULT_NEW_YEARS_2027_EVENT = Object.freeze({
  id: 'new_years_2027',
  name: "New Year's 2027 — 2× Shares",
  active: true,
  startsAtIso: '2026-12-31T00:00:00-08:00',
  endsAtIso: '2027-01-01T23:59:59-08:00',
  mapIds: ['medium_new_years_2027', 'new_years_2027', 'ny_times_square_2027', 'new_years_eve_plaza'],
  sharesMultiplier: 2.0,
  winsOnly: true,
  appliesTo: ['paper_trading', 'trading_rank'],
});

/**
 * Resolve the rank tier object for a given Shares balance.
 */
export function getTierForShares(shares) {
  const safeShares = Math.max(0, Number.isFinite(shares) ? Math.floor(shares) : 0);
  let resolved = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (safeShares >= tier.minShares) {
      resolved = tier;
    }
  }
  return resolved;
}

/**
 * Clamp updated Shares to >= 0 and return { shares, tier, delta }.
 */
export function applySharesDelta(currentShares, delta) {
  const before = Math.max(0, Number.isFinite(currentShares) ? Math.floor(currentShares) : 0);
  const rawDelta = Math.round(Number.isFinite(delta) ? delta : 0);
  const after = Math.max(0, before + rawDelta);
  const tier = getTierForShares(after);
  return {
    shares: after,
    tier: tier.id,
    tierLabel: tier.label,
    delta: after - before,
  };
}

/**
 * Normalize an events config document (`config/events`) into an array of event objects.
 */
function extractEventsList(eventsConfig) {
  if (!eventsConfig || typeof eventsConfig !== 'object') return [];
  if (Array.isArray(eventsConfig.events)) return eventsConfig.events;
  if (Array.isArray(eventsConfig.seasonalEvents)) return eventsConfig.seasonalEvents;
  if (eventsConfig.id && eventsConfig.startsAtIso && eventsConfig.endsAtIso) {
    return [eventsConfig];
  }
  return [];
}

/**
 * Evaluate whether a seasonal Shares multiplier applies for a completed match.
 *
 * SECURITY: `serverNowMs` MUST come from the server clock (e.g. `Date.now()` in Cloud Functions).
 * Any client clock field passed in `extra` is intentionally ignored.
 *
 * @param {object} params
 * @param {object|null} params.eventsConfig - Raw Firestore `config/events` document.
 * @param {number} params.serverNowMs - Authoritative server UTC epoch milliseconds.
 * @param {string} params.mapId - Map identifier played in the match.
 * @param {boolean} params.isWin - True if the player won the match.
 * @param {'paper_trading'|'trading_rank'} params.track - Target rank track.
 * @returns {{ multiplier: number, appliedEvent: object|null }}
 */
export function evaluateSeasonalEventMultiplier({
  eventsConfig,
  serverNowMs,
  mapId,
  isWin,
  track,
}) {
  if (typeof serverNowMs !== 'number' || !Number.isFinite(serverNowMs)) {
    return { multiplier: 1.0, appliedEvent: null };
  }

  const events = extractEventsList(eventsConfig);
  const normalizedMap = typeof mapId === 'string' ? mapId.trim().toLowerCase() : '';

  for (const ev of events) {
    if (!ev || ev.active === false) continue;

    const startMs = Date.parse(ev.startsAtIso);
    const endMs = Date.parse(ev.endsAtIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;

    // 1. Server UTC time window check
    if (serverNowMs < startMs || serverNowMs > endMs) continue;

    // 2. Track check (if specified)
    if (Array.isArray(ev.appliesTo) && ev.appliesTo.length > 0 && !ev.appliesTo.includes(track)) {
      continue;
    }

    // 3. Map gating check (empty/omitted mapIds means all maps qualify)
    if (Array.isArray(ev.mapIds) && ev.mapIds.length > 0) {
      const allowedMaps = ev.mapIds.map((m) => String(m).trim().toLowerCase());
      if (!allowedMaps.includes(normalizedMap)) continue;
    }

    // 4. Wins-only gating
    const winsOnly = ev.winsOnly !== false;
    if (winsOnly && !isWin) continue;

    const mult = Number(ev.sharesMultiplier);
    if (!Number.isFinite(mult) || mult <= 1.0) continue;

    return {
      multiplier: mult,
      appliedEvent: {
        id: ev.id,
        name: ev.name || ev.id,
        sharesMultiplier: mult,
        endsAtIso: ev.endsAtIso,
      },
    };
  }

  return { multiplier: 1.0, appliedEvent: null };
}

/**
 * Find the currently active seasonal event (for UI banner display), regardless of outcome/map.
 */
export function getCurrentlyActiveEvent(eventsConfig, serverNowMs = Date.now()) {
  const events = extractEventsList(eventsConfig);
  for (const ev of events) {
    if (!ev || ev.active === false) continue;
    const startMs = Date.parse(ev.startsAtIso);
    const endMs = Date.parse(ev.endsAtIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) continue;
    if (serverNowMs >= startMs && serverNowMs <= endMs) {
      return {
        id: ev.id,
        name: ev.name || ev.id,
        startsAtIso: ev.startsAtIso,
        endsAtIso: ev.endsAtIso,
        mapIds: Array.isArray(ev.mapIds) ? [...ev.mapIds] : [],
        sharesMultiplier: Number(ev.sharesMultiplier) || 1.0,
        winsOnly: ev.winsOnly !== false,
        appliesTo: Array.isArray(ev.appliesTo) ? [...ev.appliesTo] : ['paper_trading', 'trading_rank'],
      };
    }
  }
  return null;
}

/**
 * Compute Shares delta for a Ranked or Casual Skirmish match (Paper Trading Rank).
 */
export function calculateSkirmishShares({
  mode,
  aiDifficulty,
  mapId,
  isWin,
  eventsConfig,
  serverNowMs,
}) {
  if (mode !== 'ranked') {
    return {
      baseDelta: 0,
      multiplier: 1.0,
      finalDelta: 0,
      appliedEvent: null,
    };
  }

  const key = String(aiDifficulty || 'medium').trim().toLowerCase();
  const table = SKIRMISH_SHARES_BY_DIFFICULTY[key] || SKIRMISH_SHARES_BY_DIFFICULTY.medium;
  const baseDelta = isWin ? table.win : table.loss;

  const { multiplier, appliedEvent } = evaluateSeasonalEventMultiplier({
    eventsConfig,
    serverNowMs,
    mapId,
    isWin,
    track: 'paper_trading',
  });

  const finalDelta = Math.round(baseDelta * multiplier);
  return {
    baseDelta,
    multiplier,
    finalDelta,
    appliedEvent,
  };
}

/**
 * Compute Shares delta for a Ranked Online match (Trading Rank).
 */
export function calculateOnlineMatchShares({
  playlist,
  mapId,
  isWin,
  eventsConfig,
  serverNowMs,
}) {
  const key = String(playlist || 'mid_cap').trim().toLowerCase();
  const table = ONLINE_SHARES_BY_PLAYLIST[key] || ONLINE_SHARES_BY_PLAYLIST.mid_cap;
  const baseDelta = isWin ? table.win : table.loss;

  const { multiplier, appliedEvent } = evaluateSeasonalEventMultiplier({
    eventsConfig,
    serverNowMs,
    mapId,
    isWin,
    track: 'trading_rank',
  });

  const finalDelta = Math.round(baseDelta * multiplier);
  return {
    baseDelta,
    multiplier,
    finalDelta,
    appliedEvent,
  };
}
