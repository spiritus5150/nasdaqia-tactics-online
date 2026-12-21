/**
 * Nasdaqia Tactics Online v1 — Deterministic Daily Market Challenge Generator
 *
 * Generates a reproducible daily tactical puzzle/skirmish seeded strictly from
 * `marketState.market_date` (e.g. `2026-12-18`), mirroring live FoW session and
 * VIX volatility flavor, with streak/completion persistence under
 * `localStorage['nasdaqia_daily_challenge_v1']`.
 */

import {
  FACTION_LIST,
  FACTION_TO_KEY,
  createInitialState,
  isMapAvailableNow,
  validateDraft,
} from '../core';
import type {
  CanonicalGameData,
  Faction,
  MarketState,
  MatchTierId,
  StorageLike,
  VixRegime,
} from '../core';
import type { AIDifficulty } from '../state/aiBridge';
import { getPresetFor } from '../state/presets';
import { draftSmartArmy } from './DraftAI';

export const DAILY_CHALLENGE_STORAGE_KEY = 'nasdaqia_daily_challenge_v1';

export interface DailyChallenge {
  id: string;
  marketDate: string;
  seed: number;
  title: string;
  modifierFlavor: string;
  tier: MatchTierId;
  mapId: string;
  mapName: string;
  enemyFaction: Faction;
  enemyGoddessId: string;
  enemyArmyUnitIds: string[];
  difficulty: AIDifficulty;
  fogOfWarActive: boolean;
  vixRegime: VixRegime;
  enableV11Terrain: boolean;
  enableVixHazards: boolean;
}

export interface DailyChallengeRecord {
  completedDates: string[];
  currentStreak: number;
  bestStreak: number;
  lastCompletedDate: string | null;
  totalWins: number;
}

export interface DailyChallengeStatus extends DailyChallengeRecord {
  completedToday: boolean;
  marketDate: string | null;
}

// ---------------------------------------------------------------------------
// Deterministic Seeded Hashing
// ---------------------------------------------------------------------------

function fnv1a(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked storage (private browsing / sandboxed iframe)
  }
  return null;
}

function emptyRecord(): DailyChallengeRecord {
  return {
    completedDates: [],
    currentStreak: 0,
    bestStreak: 0,
    lastCompletedDate: null,
    totalWins: 0,
  };
}

function isValidIsoDate(d: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(d);
}

function dayDiff(olderIso: string, newerIso: string): number {
  const a = Date.parse(`${olderIso}T00:00:00Z`);
  const b = Date.parse(`${newerIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.NaN;
  return Math.round((b - a) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Challenge Titles & Modifier Flavor
// ---------------------------------------------------------------------------

const VIX_FLAVOR: Readonly<Record<VixRegime, string>> = {
  calm: 'Low Volatility — Clean Execution & Tempo Control',
  normal: 'Standard Trading Session — Balanced Macro Modifiers',
  elevated: 'Elevated VIX — Defensive Cover & Tight Risk Management',
  panic: 'Panic VIX Spike — High-Beta Swings & Brutal Closing Bell',
};

const TITLE_PREFIXES = [
  'Opening Bell Gauntlet',
  'Hostile Takeover Alert',
  'Earnings Call Ambush',
  'Triple Witching Showdown',
  'Short Squeeze Siege',
  'Margin Call Skirmish',
  'Bull Trap Blitz',
  'Closing Bell Crunch',
] as const;

// ---------------------------------------------------------------------------
// Daily Challenge Generator
// ---------------------------------------------------------------------------

export function createDailyChallenge(
  marketState: MarketState,
  data: CanonicalGameData
): DailyChallenge {
  const marketDate = isValidIsoDate(marketState.market_date)
    ? marketState.market_date
    : '2026-01-01';
  const seed = fnv1a(`nasdaqia_daily_challenge_v1:${marketDate}`);

  // Rotate tiers cleanly, favoring Ranked Medium ($48)
  const tierCycle: readonly MatchTierId[] = [
    'medium_ranked',
    'small',
    'medium_ranked',
    'large',
    'medium_ranked',
  ];
  const tier = tierCycle[seed % tierCycle.length];

  // Canonical map from maps/index.json filtered by seasonal availability for marketDate
  const availableTierMaps = data.mapIndex.maps
    .filter((m) => m.tier === tier && isMapAvailableNow(m, `${marketDate}T12:00:00Z`))
    .map((m) => m.map_id);
  const tierMaps = availableTierMaps.length > 0 ? availableTierMaps : data.mapIndex.tiers[tier];
  const mapId = tierMaps[(seed >>> 4) % tierMaps.length];
  const mapEntry = data.mapIndex.maps.find((m) => m.map_id === mapId);
  const mapName = mapEntry?.name ?? mapId;

  // Select enemy faction: blend live market momentum leader with daily seed variety
  const sortedByMove = [...FACTION_LIST].sort((a, b) => {
    const ka = FACTION_TO_KEY[a];
    const kb = FACTION_TO_KEY[b];
    const da = marketState.tickers[ka]?.daily_change_pct ?? 0;
    const db = marketState.tickers[kb]?.daily_change_pct ?? 0;
    return db - da || a.localeCompare(b);
  });
  const enemyFaction =
    (seed >>> 8) % 2 === 0
      ? sortedByMove[0]
      : FACTION_LIST[(seed >>> 10) % FACTION_LIST.length];

  const enemyGoddessDef = data.goddessesByFaction[enemyFaction];
  const enemyTicker = marketState.tickers[FACTION_TO_KEY[enemyFaction]];

  // Difficulty scales up with volatility or every other day
  const difficulty: AIDifficulty =
    marketState.vix.regime === 'panic' ||
    marketState.vix.regime === 'elevated' ||
    (seed >>> 14) % 2 === 0
      ? 'quant_pro'
      : 'standard';

  // Build legal seeded enemy army draft via DraftAI
  const dummyMapDef = {
    schema_version: '1.1.0',
    map_id: mapId,
    name: mapName,
    tier,
    cols: mapEntry?.cols ?? 18,
    rows: mapEntry?.rows ?? 20,
    total_tiles: mapEntry?.total_tiles ?? 360,
    flanks: mapEntry?.flanks ?? ([6, 6, 6] as [number, number, number]),
    deploy_rows: { p2_north: [0, 1, 2], p1_south: [17, 18, 19] },
    hazard_type: mapEntry?.hazard_type ?? 'hazard_server_vent',
    v11_extensions_enabled_default: true,
    symmetry: '180_rotational' as const,
    sig_2x2_verified: true,
    tactical_identity: '',
    exchange_points: [],
    art_theme: {
      backdrop_id: mapId,
      day_palette: { plain_a: '#000', plain_b: '#000', ambient: '#000' },
      night_palette: { plain_a: '#000', plain_b: '#000', ambient: '#000' },
      perimeter_props: [],
    },
    ascii_grid: Array.from({ length: mapEntry?.rows ?? 20 }, () =>
      '.'.repeat(mapEntry?.cols ?? 18)
    ),
  };

  const tempState = createInitialState({
    data,
    mapDef: dummyMapDef,
    matchSeed: seed,
    marketState,
    matchId: `daily_${marketDate}`,
    rules: {
      tier,
      mapId,
      fogOfWarActive: marketState.fog_of_war_active,
      neutralMarketMode: false,
      enableV11Terrain: true,
      enableVixHazards: marketState.vix.regime === 'panic' && tier !== 'medium_ranked',
      p2StartingFaction: enemyFaction,
    },
  });
  tempState.players.p2.faction = enemyFaction;
  tempState.players.p2.goddessId = enemyGoddessDef.id;

  let enemyArmyUnitIds = draftSmartArmy(tempState, 'p2', data, difficulty);
  if (!validateDraft(tempState, 'p2', enemyArmyUnitIds, data).ok) {
    enemyArmyUnitIds = [...getPresetFor(enemyFaction, tier).unitIds];
  }

  const titlePrefix = TITLE_PREFIXES[(seed >>> 18) % TITLE_PREFIXES.length];
  const title = `${titlePrefix}: ${mapName}`;
  const pctStr =
    enemyTicker && Number.isFinite(enemyTicker.daily_change_pct)
      ? `${enemyTicker.daily_change_pct >= 0 ? '+' : ''}${enemyTicker.daily_change_pct.toFixed(2)}%`
      : '0.00%';
  const fowNote = marketState.fog_of_war_active ? 'Forecast of War ON' : 'Open Market Vision';
  const tierLabel = tier === 'medium_ranked' ? 'Ranked $48' : tier === 'large' ? 'Large $72' : 'Small $24';
  const modifierFlavor = `${VIX_FLAVOR[marketState.vix.regime]} · ${enemyGoddessDef.ticker} ${pctStr} · ${tierLabel} · ${fowNote}`;

  return {
    id: `daily_${marketDate}`,
    marketDate,
    seed,
    title,
    modifierFlavor,
    tier,
    mapId,
    mapName,
    enemyFaction,
    enemyGoddessId: enemyGoddessDef.id,
    enemyArmyUnitIds,
    difficulty,
    fogOfWarActive: marketState.fog_of_war_active,
    vixRegime: marketState.vix.regime,
    enableV11Terrain: true,
    enableVixHazards: marketState.vix.regime === 'panic' && tier !== 'medium_ranked',
  };
}

// ---------------------------------------------------------------------------
// Streak & Completion Persistence (`nasdaqia_daily_challenge_v1`)
// ---------------------------------------------------------------------------

function readRecord(storage: StorageLike | null): DailyChallengeRecord {
  if (!storage) return emptyRecord();
  try {
    const raw = storage.getItem(DAILY_CHALLENGE_STORAGE_KEY);
    if (!raw) return emptyRecord();
    const parsed = JSON.parse(raw) as Partial<DailyChallengeRecord>;
    if (!parsed || typeof parsed !== 'object') return emptyRecord();
    const dates = Array.isArray(parsed.completedDates)
      ? Array.from(new Set(parsed.completedDates.filter((d): d is string => typeof d === 'string' && isValidIsoDate(d)))).sort()
      : [];
    return {
      completedDates: dates,
      currentStreak:
        typeof parsed.currentStreak === 'number' && Number.isFinite(parsed.currentStreak) && parsed.currentStreak >= 0
          ? Math.floor(parsed.currentStreak)
          : 0,
      bestStreak:
        typeof parsed.bestStreak === 'number' && Number.isFinite(parsed.bestStreak) && parsed.bestStreak >= 0
          ? Math.floor(parsed.bestStreak)
          : 0,
      lastCompletedDate:
        typeof parsed.lastCompletedDate === 'string' && isValidIsoDate(parsed.lastCompletedDate)
          ? parsed.lastCompletedDate
          : null,
      totalWins:
        typeof parsed.totalWins === 'number' && Number.isFinite(parsed.totalWins) && parsed.totalWins >= 0
          ? Math.floor(parsed.totalWins)
          : dates.length,
    };
  } catch {
    return emptyRecord();
  }
}

function writeRecord(storage: StorageLike | null, rec: DailyChallengeRecord): void {
  if (!storage) return;
  try {
    storage.setItem(DAILY_CHALLENGE_STORAGE_KEY, JSON.stringify(rec));
  } catch {
    // Ignore quota / readonly storage failures
  }
}

export function getDailyChallengeStatus(
  marketDate?: string,
  storage?: StorageLike | null
): DailyChallengeStatus {
  const store = storage === undefined ? getDefaultStorage() : storage;
  const rec = readRecord(store);
  const dateStr = marketDate && isValidIsoDate(marketDate) ? marketDate : null;
  return {
    ...rec,
    marketDate: dateStr,
    completedToday: dateStr ? rec.completedDates.includes(dateStr) : false,
  };
}

export function recordDailyChallengeWin(
  marketDate: string,
  storage?: StorageLike | null
): DailyChallengeStatus {
  const store = storage === undefined ? getDefaultStorage() : storage;
  const rec = readRecord(store);

  if (!isValidIsoDate(marketDate)) {
    return {
      ...rec,
      marketDate: null,
      completedToday: false,
    };
  }

  // Idempotent if today's challenge was already recorded
  if (rec.completedDates.includes(marketDate)) {
    return {
      ...rec,
      marketDate,
      completedToday: true,
    };
  }

  const nextDates = [...rec.completedDates, marketDate].sort();
  let nextStreak = 1;
  if (rec.lastCompletedDate) {
    const diff = dayDiff(rec.lastCompletedDate, marketDate);
    const prevWeekday = new Date(`${rec.lastCompletedDate}T00:00:00Z`).getUTCDay();
    const isFridayToMonday = diff === 3 && prevWeekday === 5;
    if (diff === 1 || isFridayToMonday) {
      nextStreak = rec.currentStreak + 1;
    } else if (diff < 0) {
      // Backfilled older date: keep existing streak unchanged
      nextStreak = rec.currentStreak;
    }
  }

  const nextLast =
    !rec.lastCompletedDate || dayDiff(rec.lastCompletedDate, marketDate) >= 0
      ? marketDate
      : rec.lastCompletedDate;

  const updated: DailyChallengeRecord = {
    completedDates: nextDates,
    currentStreak: nextStreak,
    bestStreak: Math.max(rec.bestStreak, nextStreak),
    lastCompletedDate: nextLast,
    totalWins: rec.totalWins + 1,
  };

  writeRecord(store, updated);
  return {
    ...updated,
    marketDate,
    completedToday: true,
  };
}
