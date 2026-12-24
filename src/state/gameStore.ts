/**
 * Nasdaqia Tactics Online v1 — Unified Game & UI State Store
 *
 * Manages:
 * - Canonical JSON, map theme, sprite index, and daily market feed loading
 * - Unified `.is-desktop` / `.is-mobile` responsive class resolution & QA override
 * - Full match lifecycle (`LOBBY` -> `GODDESS_PICK` -> `ARMY_DRAFT` -> `DEPLOY` -> `PLAYING` -> `FINISHED`)
 * - Pure reducer integration (`applyAction`), replay action recording, and AI loop
 * - Battle Theater queueing (Battle Clash vignette, Hyperscale Cut-In, Event Banners)
 * - Mutually exclusive drawers, mobile 3-state bottom unit sheet, keyboard shortcuts
 * - AudioEngine music/SFX orchestration
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  TITLE_AFTER_HOURS_TRACK_ID,
  TITLE_OPEN_MARKET_TRACK_ID,
  audioEngine,
  resolveMapMusicTrackId,
  resolveTitleLobbyMusicTrackId,
} from '../audio/AudioEngine';
import {
  DEFAULT_NEW_YEARS_2027_EVENT,
  DEFAULT_RANKING_CONFIG,
  FACTION_LIST,
  RANKED_PLAYLISTS,
  aiDifficultyToRankOpponent,
  applyAction,
  assetUrl,
  canCudaLockTarget,
  computeEffectiveStats,
  computeStateHash,
  createEmptyCareerStats,
  createInitialState,
  createPlayerRankState,
  encodeActionPacket,
  ensureCurrentQuarterSeason,
  findPlayerGoddess,
  forecastCombat,
  getActiveLimitedTimeBoards,
  getAttackableTargets,
  getCurrentQuarterSeasonId,
  getDemolishableHighGroundTargets,
  getEffectiveTerrainStats,
  getEffectiveTileType,
  getFavoriteGoddess,
  getFlankForUnitPos,
  getLegalMoves,
  getRankBadgeMeta,
  getSkillDefLookupInfo,
  getSquadModelInfo,
  getUnitPrimaryFlank,
  getUnitTiles,
  hasAlphaInMatch,
  isActiveEffectPresent,
  isLockdownImmune,
  isMapAvailableNow,
  isNewYearsSeason,
  isNonEliteCheck,
  isUnitActiveOnBoard,
  isUnitVisibleToPlayer,
  loadCanonicalData,
  loadCareerStats,
  loadMap,
  loadMarketState,
  normalizeMapId,
  loadRankState,
  mergeCareerStats,
  mergeRankStates,
  normalizeCareerStats,
  packetToHex,
  parseMapGrid,
  recordCareerMatch,
  recordPaperMatch,
  recordTradingMatch,
  sanitizeTraderHandle,
  saveCareerStats,
  saveRankState,
  selectScaledRankedAi,
  validateTraderHandle,
} from '../core';
import type {
  Action,
  AiRankOpponentId,
  BattleEvent,
  CanonicalGameData,
  CombatForecast,
  DemolishStructureForecast,
  FlankIndex,
  GameState,
  GridPos,
  MapDef,
  MarketFeedResult,
  MatchRankSummary,
  MatchTierId,
  ParsedMap,
  PlayerCareerStats,
  PlayerId,
  PlayerRankState,
  RankBadgeMeta,
  RankingConfig,
  RankingTrackId,
  ReplayActionEntry,
  ReplayLog,
  SeasonalEventConfig,
  SpriteIndex,
  UnitInstance,
  VixRegime,
} from '../core';
import type {
  LeaderboardEntry,
  RankedQueueHandle,
  RankedQueueTicket,
} from '../firebase';
import type { CameraPreset, DayNightMode, MapThemesFile } from '../render/types';
import type {
  BattleClashData,
  BattleWeaponClass,
  EventBannerData,
  EventBannerRankSummary,
  HyperscaleCutInData,
  VignetteSpeed,
} from '../ui/battle/types';
import { loadDecodedBattleImage, prewarmMatchSprites } from '../ui/battle/spritePreload';
import type { DailyChallenge } from '../ai';
import type { RichNetTransport } from '../net/TransportAdapter';
import { ensureAIControllerLoaded, getAIController } from './aiBridge';
import type { AIDifficulty } from './aiBridge';
import { getPresetFor } from './presets';
import { saveReplayToHistory } from './replayStore';
import {
  loadSavedArmies,
  mergeAndPersistSavedArmies,
  parseSavedArmiesJson,
} from './savedArmies';
import type { SavedArmy } from './savedArmies';
import { ALPHA_ACTIVE_SUNSET_ID, buildSkillPreview } from './skillPreview';
import type { TargetingSkillState } from './skillPreview';
import { createTransportAsync } from './transportBridge';
import type { NetMessage, NetTransport } from './transportBridge';
import { TUTORIAL_STEPS } from './tutorialSteps';
import { FACTION_META } from '../ui/uiIcons';
import { readFirestoreMarketState } from '../firebase/marketClient';

// Cached dynamic loader so Firebase SDK (~1.6 MB) is never pulled into the initial entry chunk (PF-01 / PF-12)
let firebaseModPromise: Promise<typeof import('../firebase')> | null = null;
function loadFirebase(): Promise<typeof import('../firebase')> {
  if (!firebaseModPromise) {
    firebaseModPromise = import('../firebase');
  }
  return firebaseModPromise;
}

const readPrimaryMarketState = () => readFirestoreMarketState();

const ROOM_CODE_URL_REGEX = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/;
function parseRoomCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('room') ?? '').trim().toUpperCase();
    return ROOM_CODE_URL_REGEX.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

interface PendingTradingClaim {
  ticketId: string;
  role: 'host' | 'guest';
  uid: string;
}

const PENDING_TRADING_CLAIMS_KEY = 'nasdaqia_pending_trading_claims_v1';

function loadPendingTradingClaims(): PendingTradingClaim[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PENDING_TRADING_CLAIMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is PendingTradingClaim =>
        Boolean(c) &&
        typeof c === 'object' &&
        typeof (c as PendingTradingClaim).ticketId === 'string' &&
        ((c as PendingTradingClaim).role === 'host' || (c as PendingTradingClaim).role === 'guest') &&
        typeof (c as PendingTradingClaim).uid === 'string'
    );
  } catch {
    return [];
  }
}

function savePendingTradingClaims(claims: PendingTradingClaim[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PENDING_TRADING_CLAIMS_KEY, JSON.stringify(claims.slice(0, 12)));
  } catch {
    // Ignore quota errors
  }
}

function addPendingTradingClaim(claim: PendingTradingClaim): void {
  const existing = loadPendingTradingClaims().filter((c) => c.ticketId !== claim.ticketId);
  savePendingTradingClaims([claim, ...existing]);
}

function removePendingTradingClaim(ticketId: string): void {
  savePendingTradingClaims(loadPendingTradingClaims().filter((c) => c.ticketId !== ticketId));
}

function isRichNetTransport(t: NetTransport | null): t is RichNetTransport {
  return Boolean(
    t &&
      typeof (t as Partial<RichNetTransport>).onEnvelope === 'function' &&
      typeof (t as Partial<RichNetTransport>).verifyActionStateHash === 'function'
  );
}

export type { TargetingSkillState } from './skillPreview';

export type AppScreen =
  | 'title'
  | 'draft'
  | 'match'
  | 'builder'
  | 'codex'
  | 'jukebox'
  | 'replay';

export type MatchMode =
  | 'skirmish'
  | 'ranked_skirmish'
  | 'draft'
  | 'online'
  | 'ranked_online'
  | 'daily'
  | 'hotseat'
  | 'tutorial';

export interface ActiveRankedMatchMeta {
  track: RankingTrackId;
  playlistName: string;
  tier: MatchTierId;
  opponentId: AiRankOpponentId;
  opponentLabel: string;
  opponentShares: number;
}

export type UiModeOverride = 'auto' | 'mobile' | 'desktop';
export type ActiveDrawer = null | 'goddess' | 'log' | 'legend' | 'settings';
export type MarketModeChoice = 'auto' | 'open' | 'fow';

export interface MatchSetupConfig {
  mode: MatchMode;
  tier: MatchTierId;
  mapId: string;
  difficulty: AIDifficulty;
  marketMode: MarketModeChoice;
  enableV11Terrain: boolean;
  enableVixHazards: boolean;
  neutralMarketMode: boolean;
}

export interface ToastItem {
  id: number;
  text: string;
  kind: 'info' | 'warn' | 'error' | 'bull';
}

export interface UiPrefs {
  uiModeOverride: UiModeOverride;
  dayNightMode: DayNightMode;
  vixRegimeOverride: VixRegime | null;
  vignetteSpeed: VignetteSpeed;
  reducedMotion: boolean;
  lowFx: boolean;
  colorblindAssist: boolean;
  showCoords: boolean;
  showFlankDividers: boolean;
}

const UI_PREFS_KEY = 'nasdaqia_ui_prefs_v1';

const DEFAULT_UI_PREFS: UiPrefs = {
  uiModeOverride: 'auto',
  dayNightMode: 'auto',
  vixRegimeOverride: null,
  vignetteSpeed: 'normal',
  reducedMotion: false,
  lowFx: false,
  colorblindAssist: false,
  showCoords: false,
  showFlankDividers: true,
};

function loadUiPrefs(): UiPrefs {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_UI_PREFS };
  try {
    const raw = window.localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UI_PREFS };
    const parsed = JSON.parse(raw) as Partial<UiPrefs>;
    return {
      uiModeOverride:
        parsed.uiModeOverride === 'mobile' || parsed.uiModeOverride === 'desktop'
          ? parsed.uiModeOverride
          : 'auto',
      dayNightMode:
        parsed.dayNightMode === 'day' || parsed.dayNightMode === 'night'
          ? parsed.dayNightMode
          : 'auto',
      vixRegimeOverride: parsed.vixRegimeOverride ?? null,
      vignetteSpeed:
        parsed.vignetteSpeed === 'fast' || parsed.vignetteSpeed === 'skip'
          ? parsed.vignetteSpeed
          : 'normal',
      reducedMotion: Boolean(parsed.reducedMotion),
      lowFx: Boolean(parsed.lowFx),
      colorblindAssist: Boolean(parsed.colorblindAssist),
      showCoords: Boolean(parsed.showCoords),
      showFlankDividers: parsed.showFlankDividers ?? true,
    };
  } catch {
    return { ...DEFAULT_UI_PREFS };
  }
}

function persistUiPrefs(prefs: UiPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function resolveIsMobile(override: UiModeOverride): boolean {
  if (override === 'mobile') return true;
  if (override === 'desktop') return false;
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
  const narrow = window.innerWidth < 1024;
  return narrow || (coarse && noHover);
}

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface RankedQueueState {
  status: 'idle' | 'searching' | 'matched' | 'connecting' | 'error';
  playlistId: MatchTierId | null;
  elapsedSec: number;
  searchWindow: number;
  opponentHandle: string | null;
  opponentShares: number | null;
  roomCode: string | null;
  error: string | null;
}

interface RankedOnlineMatchContext {
  opponentUid: string;
  opponentHandle: string;
  opponentShares: number;
  ticketId: string;
  role: 'host' | 'guest';
}

const TRADER_HANDLE_STORAGE_KEY = 'nasdaqia_trader_handle_v1';

const IDLE_RANKED_QUEUE_STATE: RankedQueueState = {
  status: 'idle',
  playlistId: null,
  elapsedSec: 0,
  searchWindow: 250,
  opponentHandle: null,
  opponentShares: null,
  roomCode: null,
  error: null,
};

function computeRankedSearchWindow(elapsedSec: number): number {
  if (elapsedSec >= 45) return 10000;
  if (elapsedSec >= 30) return 1000;
  if (elapsedSec >= 15) return 500;
  return 250;
}

function loadLocalTraderHandle(): string {
  if (typeof window === 'undefined' || !window.localStorage) return 'Trader';
  try {
    const raw = window.localStorage.getItem(TRADER_HANDLE_STORAGE_KEY);
    if (!raw) return 'Trader';
    return sanitizeTraderHandle(raw);
  } catch {
    return 'Trader';
  }
}

function saveLocalTraderHandle(handle: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(TRADER_HANDLE_STORAGE_KEY, sanitizeTraderHandle(handle));
  } catch {
    // Ignore storage quota errors
  }
}

function parseCloudRankState(json: string, cfg: RankingConfig): PlayerRankState | null {
  if (typeof json !== 'string' || !json.trim()) return null;
  try {
    const parsed = JSON.parse(json) as Partial<PlayerRankState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.paper || !parsed.trading) return null;
    const base = createPlayerRankState(getCurrentQuarterSeasonId(), cfg);
    return {
      version: parsed.version ?? base.version,
      seasonId: parsed.seasonId ?? base.seasonId,
      paper: {
        ...base.paper,
        ...parsed.paper,
      },
      trading: {
        ...base.trading,
        ...parsed.trading,
        recentOpponents: Array.isArray(parsed.trading.recentOpponents)
          ? parsed.trading.recentOpponents
          : [],
      },
      seasonHistory: Array.isArray(parsed.seasonHistory) ? parsed.seasonHistory : [],
    };
  } catch {
    return null;
  }
}

function parseCloudCareerStats(json: string): PlayerCareerStats {
  if (typeof json !== 'string' || !json.trim()) return createEmptyCareerStats();
  try {
    return normalizeCareerStats(JSON.parse(json));
  } catch {
    return createEmptyCareerStats();
  }
}

export interface BoardVisualEvent {
  seq: number;
  kind: 'move' | 'attack' | 'popup';
  unitId?: string;
  from?: GridPos;
  to?: GridPos;
  path?: GridPos[];
  isCrit?: boolean;
  isMissile?: boolean;
  text?: string;
  color?: string;
}

export interface GameStoreValue {
  // Data bootstrap
  ready: boolean;
  loadError: string | null;
  data: CanonicalGameData | null;
  mapThemes: MapThemesFile | null;
  spriteIndex: SpriteIndex | null;
  marketFeed: MarketFeedResult | null;
  mapsById: Record<string, MapDef>;
  ensureMapLoaded: (mapId: string) => Promise<MapDef | null>;

  // Navigation & overlays
  hasEnteredExchange: boolean;
  enterExchange: (opts?: { muted?: boolean }) => void;
  screen: AppScreen;
  setScreen: (s: AppScreen) => void;
  setupModalOpen: boolean;
  setSetupModalOpen: (open: boolean) => void;
  onlineModalOpen: boolean;
  setOnlineModalOpen: (open: boolean) => void;
  rankingsModalOpen: boolean;
  setRankingsModalOpen: (open: boolean) => void;
  rankedPlaylistModalTrack: RankingTrackId | null;
  rankedPlaylistFeaturedMapId: string | null;
  rankedPlaylistFeaturedMapIds: string[];
  openRankedPlaylist: (
    track: RankingTrackId,
    opts?: { featuredMapId?: string | null; featuredMapIds?: readonly string[] | null }
  ) => void;
  clearRankedPlaylistFeaturedMap: () => void;
  closeRankedPlaylist: () => void;
  accountModalOpen: boolean;
  setAccountModalOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  activeDrawer: ActiveDrawer;
  openDrawer: (drawer: ActiveDrawer) => void;
  closeAllDrawers: () => void;

  // Dual Shares Ranking System (v1.1)
  rankingConfig: RankingConfig;
  rankState: PlayerRankState;
  paperRankBadge: RankBadgeMeta;
  tradingRankBadge: RankBadgeMeta;
  lastMatchRankSummary: MatchRankSummary | null;
  activeRankedMatchMeta: ActiveRankedMatchMeta | null;
  activeSeasonalEvent: SeasonalEventConfig | null;

  // Cloud Account, Career Stats, Global Leaderboards & Ranked Online Matchmaking (v1.8)
  authUser: AuthUserSummary | null;
  authLoading: boolean;
  authError: string | null;
  authPopupFallbackUrl: string | null;
  traderHandle: string;
  needsHandleSetup: boolean;
  handleLocked: boolean;
  careerStats: PlayerCareerStats;
  leaderboardPaper: LeaderboardEntry[];
  leaderboardTrading: LeaderboardEntry[];
  leaderboardLoading: boolean;
  leaderboardError: string | null;
  signInWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  saveTraderHandle: (rawHandle: string) => Promise<{ ok: boolean; error?: string }>;
  refreshLeaderboards: () => Promise<void>;
  savedArmies: SavedArmy[];
  refreshSavedArmies: () => void;
  syncSavedArmiesNow: () => Promise<void>;
  rankedQueueState: RankedQueueState;
  startRankedOnlineQueue: (
    tier: MatchTierId,
    forcedMapId?: string,
    rotationTargets?: ReadonlyArray<{ playlistId: MatchTierId; mapId: string }>
  ) => Promise<void>;
  cancelRankedOnlineQueue: () => Promise<void>;

  // Responsive & QA prefs
  prefs: UiPrefs;
  updatePrefs: (patch: Partial<UiPrefs>) => void;
  resetPrefsToDefaults: () => void;
  cycleUiMode: () => void;
  isMobile: boolean;
  isLandscape: boolean;
  viewportSize: { w: number; h: number };

  // Audio snapshot
  audioMuted: boolean;
  toggleMute: () => void;

  // Match setup & state
  setupConfig: MatchSetupConfig;
  setSetupConfig: (patch: Partial<MatchSetupConfig>) => void;
  startMatch: (
    override?: Partial<MatchSetupConfig> & {
      matchSeed?: number;
      viewerPlayer?: PlayerId;
      transport?: NetTransport | null;
    }
  ) => Promise<void>;
  startQuickSkirmish: () => Promise<void>;
  startRankedSkirmish: (tier: MatchTierId, forcedMapId?: string) => Promise<void>;
  startTutorialMatch: () => Promise<void>;
  startDailyChallenge: () => Promise<void>;
  leaveMatchToTitle: () => void;

  matchMode: MatchMode;
  gameState: GameState | null;
  parsedMap: ParsedMap | null;
  viewerPlayer: PlayerId;
  activeReplayToView: ReplayLog | null;
  setActiveReplayToView: (replay: ReplayLog | null) => void;
  currentReplayLog: ReplayLog | null;

  // Interactive board state
  cameraPreset: CameraPreset;
  setCameraPreset: (p: CameraPreset) => void;
  selectedUnitId: string | null;
  setSelectedUnitId: (id: string | null) => void;
  hoveredTile: GridPos | null;
  hoveredScreenPos: { x: number; y: number } | null;
  setHoveredTile: (pos: GridPos | null, screenPos?: { x: number; y: number } | null) => void;
  pendingDeployUnitId: string | null;
  setPendingDeployUnitId: (id: string | null) => void;
  targetingSkill: TargetingSkillState | null;
  setTargetingSkill: (t: TargetingSkillState | null) => void;
  demolishMode: boolean;
  toggleDemolishMode: () => void;
  unitSheetState: 0 | 1 | 2;
  setUnitSheetState: (s: 0 | 1 | 2) => void;
  unitDockCollapsed: boolean;
  setUnitDockCollapsed: (c: boolean) => void;
  rightRailOpen: boolean;
  setRightRailOpen: (open: boolean) => void;
  rightRailTab: 'log' | 'legend';
  setRightRailTab: (t: 'log' | 'legend') => void;
  privacyCurtainOpen: boolean;
  dismissPrivacyCurtain: () => void;
  aiThinking: boolean;

  // Computed tactical overlays
  reachableMoves: ReturnType<typeof getLegalMoves>;
  attackableTargetIds: Set<string>;
  attackableTiles: GridPos[];
  demolishableTargets: DemolishStructureForecast[];
  demolishableTiles: GridPos[];
  skillTargetTiles: { allyTiles: GridPos[]; enemyTiles: GridPos[] };
  deployZones: GridPos[];
  activeForecast: CombatForecast | null;
  hoveredDemolishForecast: DemolishStructureForecast | null;
  boardEvents: BoardVisualEvent[];

  // Actions
  dispatchAction: (action: Action, opts?: { fromRemote?: boolean }) => { ok: boolean; error?: string };
  handleTileClick: (pos: GridPos) => void;
  handleUnitClick: (unitId: string, pos: GridPos) => void;
  submitBlindGoddessPick: (goddessId: string, draftPlayer?: PlayerId) => void;
  submitArmyDraft: (unitIds: string[], draftPlayer?: PlayerId) => void;
  autoDeployCurrentPlayer: () => void;
  confirmDeployment: () => void;
  cycleNextReadyUnit: () => void;
  triggerEndTurn: () => void;
  triggerUndoMove: () => void;
  triggerHyperscale: () => void;
  triggerSkillButton: (actor: UnitInstance, skillId: string, skillName?: string, hypeCost?: number) => void;
  confirmPreviewedSkill: () => void;
  castFlankSkill: (flank: FlankIndex) => void;
  resolveProPilotChoice: (payUnitIds: string[], bulkBuyout?: boolean) => void;
  triggerRevealTwoDrive: (unitId: string) => void;
  triggerSunsetUnit: (unitId: string) => void;
  triggerForfeit: () => void;

  // Battle theater state
  activeClash: BattleClashData | null;
  dismissClash: () => void;
  activeCutIn: HyperscaleCutInData | null;
  dismissCutIn: () => void;
  activeBanner: EventBannerData | null;
  dismissBanner: () => void;

  // Tutorial Coach
  tutorialStep: number | null;
  advanceTutorial: () => void;
  prevTutorial: () => void;
  skipTutorial: () => void;

  // Hotseat draft helper
  hotseatDraftPlayer: PlayerId;
  setHotseatDraftPlayer: (p: PlayerId) => void;

  // Online stub state
  onlineRoomCode: string | null;
  setOnlineRoomCode: (code: string | null) => void;

  // Toasts
  toasts: ToastItem[];
  pushToast: (text: string, kind?: ToastItem['kind']) => void;
}

const GameStoreContext = createContext<GameStoreValue | null>(null);

export const useGameStore = (): GameStoreValue => {
  const ctx = useContext(GameStoreContext);
  if (!ctx) throw new Error('useGameStore must be used inside <GameStoreProvider>');
  return ctx;
};

const FLANK_NAMES: readonly string[] = ['WEST', 'CENTER', 'EAST'];

export function rawSpritePath(
  spriteIndex: SpriteIndex | null,
  defId: string,
  variant:
    | 'idle'
    | 'attack'
    | 'reaction'
    | 'hyperscaleIdle'
    | 'hyperscaleAttack'
    | 'hyperscaleReaction'
    | 'hyperscaleCutin'
): string | undefined {
  const entry = spriteIndex?.sprites[defId];
  if (!entry) return undefined;
  if (variant === 'hyperscaleReaction') {
    return entry.hyperscaleReaction ?? entry.hyperscaleIdle ?? entry.idle ?? undefined;
  }
  if (variant === 'hyperscaleAttack') {
    return entry.hyperscaleAttack ?? entry.hyperscaleIdle ?? entry.idle ?? undefined;
  }
  return entry[variant] ?? entry.idle ?? undefined;
}

export function resolveModelSpritePath(
  spriteIndex: SpriteIndex | null,
  defId: string,
  variant: 'idle' | 'attack' | 'reaction',
  opts?: { isHyperscale?: boolean; liveModels?: number; baseModels?: number }
): string | undefined {
  const entry = spriteIndex?.sprites[defId];
  if (!entry) return undefined;
  const baseModels = opts?.baseModels ?? 1;
  if (
    !opts?.isHyperscale &&
    baseModels > 1 &&
    opts?.liveModels &&
    opts.liveModels > 0 &&
    opts.liveModels < baseModels
  ) {
    const key = String(opts.liveModels) as '1' | '2';
    return entry.modelVariants?.[key]?.[variant] ?? rawSpritePath(spriteIndex, defId, variant);
  }
  if (opts?.isHyperscale) {
    const hsVariant =
      variant === 'attack'
        ? 'hyperscaleAttack'
        : variant === 'reaction'
          ? 'hyperscaleReaction'
          : 'hyperscaleIdle';
    return rawSpritePath(spriteIndex, defId, hsVariant);
  }
  return rawSpritePath(spriteIndex, defId, variant);
}

function prewarmModelVariantSprites(
  units: ReadonlyArray<{ defId: string }>,
  spriteIndex: SpriteIndex | null
): void {
  if (!spriteIndex || typeof Image === 'undefined') return;
  const seen = new Set<string>();
  const variantUrls: string[] = [];
  for (const unit of units) {
    if (seen.has(unit.defId)) continue;
    seen.add(unit.defId);
    const mv = spriteIndex.sprites[unit.defId]?.modelVariants;
    if (!mv) continue;
    for (const key of ['2', '1'] as const) {
      const set = mv[key];
      if (!set) continue;
      if (set.idle) variantUrls.push(set.idle);
      if (set.attack) variantUrls.push(set.attack);
      if (set.reaction) variantUrls.push(set.reaction);
    }
  }
  if (variantUrls.length === 0) return;
  const start = () => {
    for (const rel of variantUrls) {
      void loadDecodedBattleImage(rel, 0);
    }
  };
  if (typeof window !== 'undefined') {
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }
    ).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(start, { timeout: 300 });
    } else {
      globalThis.setTimeout(start, 40);
    }
  } else {
    start();
  }
}

export const GameStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<CanonicalGameData | null>(null);
  const [mapThemes, setMapThemes] = useState<MapThemesFile | null>(null);
  const [spriteIndex, setSpriteIndex] = useState<SpriteIndex | null>(null);
  const [marketFeed, setMarketFeed] = useState<MarketFeedResult | null>(null);
  const marketFeedRef = useRef<MarketFeedResult | null>(marketFeed);
  marketFeedRef.current = marketFeed;
  const lastMarketFetchAtRef = useRef<number>(0);
  const [mapsById, setMapsById] = useState<Record<string, MapDef>>({});

  const [prefs, setPrefs] = useState<UiPrefs>(() => loadUiPrefs());
  const [isMobile, setIsMobile] = useState<boolean>(() => resolveIsMobile(loadUiPrefs().uiModeOverride));
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : true
  );
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() =>
    typeof window !== 'undefined'
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 1280, h: 720 }
  );

  const [audioMuted, setAudioMuted] = useState<boolean>(() => audioEngine.muted);
  const [hasEnteredExchange, setHasEnteredExchange] = useState(false);
  const hasEnteredExchangeRef = useRef(false);
  const startingMatchRef = useRef(false);

  const enterExchange = useCallback((opts?: { muted?: boolean }) => {
    if (hasEnteredExchangeRef.current) return;
    hasEnteredExchangeRef.current = true;
    if (opts?.muted === true) {
      audioEngine.setMuted(true);
    } else if (opts?.muted === false) {
      audioEngine.setMuted(false);
    }
    // Trigger opening bell and market-aware lobby music synchronously inside the user gesture;
    // playMusic runs directly on mobile/iOS/WebKit without waiting on AudioContext.resume().
    void audioEngine.unlock();
    if (!opts?.muted && !audioEngine.muted) {
      audioEngine.playSfx('sfx_opening_bell_ring', { volume: 0.45 });
    }
    void audioEngine.playMusic(resolveTitleLobbyMusicTrackId(marketFeedRef.current?.state), {
      fadeMs: 450,
    });
    setHasEnteredExchange(true);
  }, []);

  const [screen, setScreen] = useState<AppScreen>('title');
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [onlineModalOpen, setOnlineModalOpen] = useState(false);
  const [rankingsModalOpen, setRankingsModalOpen] = useState(false);
  const [rankedPlaylistModalTrack, setRankedPlaylistModalTrack] = useState<RankingTrackId | null>(null);
  const [rankedPlaylistFeaturedMapId, setRankedPlaylistFeaturedMapId] = useState<string | null>(null);
  const [rankedPlaylistFeaturedMapIds, setRankedPlaylistFeaturedMapIds] = useState<string[]>([]);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);

  const openRankedPlaylist = useCallback(
    (
      track: RankingTrackId,
      opts?: { featuredMapId?: string | null; featuredMapIds?: readonly string[] | null }
    ) => {
      setSetupModalOpen(false);
      setOnlineModalOpen(false);
      setRankingsModalOpen(false);
      setAccountModalOpen(false);
      const nextIds = Array.isArray(opts?.featuredMapIds)
        ? opts!.featuredMapIds
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
            .map((id) => normalizeMapId(id))
        : [];
      setRankedPlaylistFeaturedMapIds(nextIds);
      setRankedPlaylistFeaturedMapId(
        opts?.featuredMapId ? normalizeMapId(opts.featuredMapId) : nextIds[0] ?? null
      );
      setRankedPlaylistModalTrack(track);
    },
    []
  );

  const clearRankedPlaylistFeaturedMap = useCallback(() => {
    setRankedPlaylistFeaturedMapId(null);
    setRankedPlaylistFeaturedMapIds([]);
  }, []);

  const closeRankedPlaylist = useCallback(() => {
    setRankedPlaylistModalTrack(null);
    setRankedPlaylistFeaturedMapId(null);
    setRankedPlaylistFeaturedMapIds([]);
  }, []);

  const [rankingConfig, setRankingConfig] = useState<RankingConfig>(DEFAULT_RANKING_CONFIG);
  const [rankState, setRankState] = useState<PlayerRankState>(() => {
    const loaded = loadRankState();
    const { state: rolled, rolledOver } = ensureCurrentQuarterSeason(loaded);
    if (rolledOver) saveRankState(rolled);
    return rolled;
  });
  const [lastMatchRankSummary, setLastMatchRankSummary] = useState<MatchRankSummary | null>(null);
  const [activeRankedMatchMeta, setActiveRankedMatchMeta] = useState<ActiveRankedMatchMeta | null>(null);
  const activeRankedMatchMetaRef = useRef<ActiveRankedMatchMeta | null>(null);
  activeRankedMatchMetaRef.current = activeRankedMatchMeta;
  const [activeSeasonalEvent, setActiveSeasonalEvent] = useState<SeasonalEventConfig | null>(() =>
    isNewYearsSeason() ? DEFAULT_NEW_YEARS_2027_EVENT : null
  );
  const activeSeasonalEventRef = useRef<SeasonalEventConfig | null>(activeSeasonalEvent);
  activeSeasonalEventRef.current = activeSeasonalEvent;
  const rankedSkirmishSessionIdRef = useRef<string | null>(null);
  const rankStateRef = useRef<PlayerRankState>(rankState);
  rankStateRef.current = rankState;
  const rankingConfigRef = useRef<RankingConfig>(rankingConfig);
  rankingConfigRef.current = rankingConfig;
  const recordedRankMatchIdRef = useRef<string | null>(null);
  const recordedCareerMatchIdRef = useRef<string | null>(null);
  const hyperscalesThisMatchRef = useRef<number>(0);

  // Cloud Account, Career Stats, Global Leaderboards & Ranked Online Matchmaking (v1.8)
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authPopupFallbackUrl, setAuthPopupFallbackUrl] = useState<string | null>(null);
  const [traderHandle, setTraderHandle] = useState<string>(() => loadLocalTraderHandle());
  const [needsHandleSetup, setNeedsHandleSetup] = useState<boolean>(false);
  const [handleLocked, setHandleLocked] = useState<boolean>(false);
  const [careerStats, setCareerStats] = useState<PlayerCareerStats>(() => loadCareerStats());
  const [savedArmies, setSavedArmies] = useState<SavedArmy[]>(() => loadSavedArmies());
  const refreshSavedArmies = useCallback(() => {
    setSavedArmies(loadSavedArmies());
  }, []);
  const [leaderboardPaper, setLeaderboardPaper] = useState<LeaderboardEntry[]>([]);
  const [leaderboardTrading, setLeaderboardTrading] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [rankedQueueState, setRankedQueueState] = useState<RankedQueueState>(IDLE_RANKED_QUEUE_STATE);

  const authUserRef = useRef<AuthUserSummary | null>(authUser);
  authUserRef.current = authUser;
  const traderHandleRef = useRef<string>(traderHandle);
  traderHandleRef.current = traderHandle;
  const hasCustomHandleRef = useRef<boolean>(false);
  const cloudProfileHydratedRef = useRef<boolean>(false);
  const careerStatsRef = useRef<PlayerCareerStats>(careerStats);
  careerStatsRef.current = careerStats;
  const authSyncSeqRef = useRef<number>(0);
  const firebaseAuthStartedRef = useRef<boolean>(false);
  const firebaseAuthUnsubRef = useRef<(() => void) | null>(null);
  const matchSeqRef = useRef<number>(0);
  const mapsByIdRef = useRef<Record<string, MapDef>>(mapsById);
  mapsByIdRef.current = mapsById;
  const inFlightMapsRef = useRef<Map<string, Promise<MapDef | null>>>(new Map());
  const screenRef = useRef<AppScreen>(screen);
  screenRef.current = screen;
  const activeDrawerRef = useRef<ActiveDrawer>(activeDrawer);
  activeDrawerRef.current = activeDrawer;
  const rankedOnlineMatchRef = useRef<RankedOnlineMatchContext | null>(null);
  const rankedQueueHandleRef = useRef<RankedQueueHandle | null>(null);
  const rankedQueueTimerRef = useRef<number | null>(null);
  const rankedQueueSearchWindowRef = useRef<number>(250);
  const rankedTransportRef = useRef<NetTransport | null>(null);
  const activeNetTransportRef = useRef<NetTransport | null>(null);
  const netTransportUnsubsRef = useRef<Array<() => void>>([]);
  const pendingTicketUnsubRef = useRef<(() => void) | null>(null);

  const paperRankBadge = useMemo(
    () => getRankBadgeMeta(rankState.paper, 'paper', rankingConfig),
    [rankState.paper, rankingConfig]
  );
  const tradingRankBadge = useMemo(
    () => getRankBadgeMeta(rankState.trading, 'trading', rankingConfig),
    [rankState.trading, rankingConfig]
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as { __NASDAQIA_RANK_STATE__?: unknown }).__NASDAQIA_RANK_STATE__ = {
        seasonId: rankState.seasonId,
        paper: paperRankBadge,
        trading: tradingRankBadge,
        lastMatchRankSummary,
        activeRankedMatchMeta,
      };
    }
  }, [rankState.seasonId, paperRankBadge, tradingRankBadge, lastMatchRankSummary, activeRankedMatchMeta]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as unknown as { __NASDAQIA_AUTH_STATE__?: unknown }).__NASDAQIA_AUTH_STATE__ = {
        signedIn: authUser !== null,
        traderHandle,
        firebaseReady: true,
        queueStatus: rankedQueueState.status,
        careerMatches: careerStats.totalMatches,
      };
    }
  }, [authUser, traderHandle, rankedQueueState.status, careerStats.totalMatches]);

  const [setupConfig, setSetupConfigState] = useState<MatchSetupConfig>({
    mode: 'skirmish',
    tier: 'medium_ranked',
    mapId: 'medium_ipo_trading_floor',
    difficulty: 'standard',
    marketMode: 'auto',
    enableV11Terrain: true,
    enableVixHazards: false,
    neutralMarketMode: false,
  });

  const [matchMode, setMatchMode] = useState<MatchMode>('skirmish');
  const [gameState, setGameState] = useState<GameState | null>(null);
  const gameStateRef = useRef<GameState | null>(null);
  gameStateRef.current = gameState;
  const [parsedMap, setParsedMap] = useState<ParsedMap | null>(null);
  const [viewerPlayer, setViewerPlayer] = useState<PlayerId>('p1');
  const [hotseatDraftPlayer, setHotseatDraftPlayer] = useState<PlayerId>('p1');

  const [activeReplayToView, setActiveReplayToView] = useState<ReplayLog | null>(null);
  const [currentReplayLog, setCurrentReplayLog] = useState<ReplayLog | null>(null);
  const replayActionsRef = useRef<ReplayActionEntry[]>([]);

  const [cameraPreset, setCameraPresetState] = useState<CameraPreset>('orbit_2_5d');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [hoveredTile, setHoveredTileState] = useState<GridPos | null>(null);
  const [hoveredScreenPos, setHoveredScreenPos] = useState<{ x: number; y: number } | null>(null);
  const [pendingDeployUnitId, setPendingDeployUnitId] = useState<string | null>(null);
  const [targetingSkill, setTargetingSkill] = useState<TargetingSkillState | null>(null);
  const [demolishMode, setDemolishMode] = useState(false);
  const [unitSheetState, setUnitSheetState] = useState<0 | 1 | 2>(0);
  const [unitDockCollapsed, setUnitDockCollapsed] = useState(false);
  const [rightRailOpen, setRightRailOpen] = useState(true);
  const [rightRailTab, setRightRailTab] = useState<'log' | 'legend'>('log');
  const [privacyCurtainOpen, setPrivacyCurtainOpen] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);

  const selectedUnitIdRef = useRef<string | null>(null);
  selectedUnitIdRef.current = selectedUnitId;
  const targetingSkillRef = useRef<TargetingSkillState | null>(null);
  targetingSkillRef.current = targetingSkill;
  const demolishModeRef = useRef(false);
  demolishModeRef.current = demolishMode;
  const hoveredTileRef = useRef<GridPos | null>(null);
  hoveredTileRef.current = hoveredTile;
  const prewarmedKeyRef = useRef<string>('');

  const theaterSeqRef = useRef(1);
  const [clashQueue, setClashQueue] = useState<BattleClashData[]>([]);
  const [cutInQueue, setCutInQueue] = useState<HyperscaleCutInData[]>([]);
  const [bannerQueue, setBannerQueue] = useState<EventBannerData[]>([]);
  const [aiPostOverlayCooldown, setAiPostOverlayCooldown] = useState(false);
  const prevOverlayBusyRef = useRef(false);
  const dismissedClashIdsRef = useRef<Set<string>>(new Set());
  const dismissedCutInIdsRef = useRef<Set<string>>(new Set());
  const dismissedBannerIdsRef = useRef<Set<string>>(new Set());

  // Priority gate: Privacy Curtain > Cut-In > Battle Clash > Event Banner (so lethal clash finishes before VICTORY/DEFEAT!)
  const activeCutIn = privacyCurtainOpen ? null : (cutInQueue[0] ?? null);
  const activeClash = privacyCurtainOpen || activeCutIn ? null : (clashQueue[0] ?? null);
  const activeBanner = privacyCurtainOpen || activeCutIn || activeClash ? null : (bannerQueue[0] ?? null);

  const activeClashRef = useRef<BattleClashData | null>(null);
  activeClashRef.current = activeClash;
  const activeCutInRef = useRef<HyperscaleCutInData | null>(null);
  activeCutInRef.current = activeCutIn;
  const activeBannerRef = useRef<EventBannerData | null>(null);
  activeBannerRef.current = activeBanner;

  const enqueueClash = useCallback((item: BattleClashData) => {
    const id = item.id ?? `clash_${theaterSeqRef.current++}`;
    setClashQueue((prev) => [...prev, { ...item, id }]);
  }, []);

  const enqueueCutIn = useCallback((item: HyperscaleCutInData) => {
    const id = item.id ?? `cutin_${theaterSeqRef.current++}`;
    setCutInQueue((prev) => [...prev, { ...item, id }]);
  }, []);

  const enqueueBanner = useCallback((item: EventBannerData) => {
    const id = item.id ?? `banner_${theaterSeqRef.current++}`;
    setBannerQueue((prev) => {
      if (item.kind === 'VICTORY' || item.kind === 'DEFEAT') {
        return [{ ...item, id }];
      }
      // Don't enqueue transient mid-match banners on top of a pending endgame overlay
      if (prev.some((b) => b.kind === 'VICTORY' || b.kind === 'DEFEAT')) {
        return prev;
      }
      if (
        item.kind === 'TURN_START' &&
        item.turnNumber !== undefined &&
        prev.some((b) => b.kind === 'TURN_START' && b.turnNumber === item.turnNumber)
      ) {
        return prev;
      }
      // Deduplicate identical transient banners already queued (e.g., AI Boom/Bust or repeated passive triggers)
      if (
        prev.some(
          (b) =>
            b.kind === item.kind &&
            b.title === item.title &&
            b.owner === item.owner &&
            b.round === item.round
        )
      ) {
        return prev;
      }
      // Keep backlog bounded during rapid actions while preserving endgame cards
      return [...prev.slice(-5), { ...item, id }];
    });
  }, []);

  const clearTransientBanners = useCallback(() => {
    setBannerQueue((prev) => prev.filter((b) => b.kind === 'VICTORY' || b.kind === 'DEFEAT'));
  }, []);

  const dismissBannersByKind = useCallback((kind: EventBannerData['kind']) => {
    setBannerQueue((prev) => prev.filter((b) => b.kind !== kind));
  }, []);

  const clearTheaterQueues = useCallback(() => {
    setClashQueue([]);
    setCutInQueue([]);
    setBannerQueue([]);
    setAiPostOverlayCooldown(false);
    prevOverlayBusyRef.current = false;
    dismissedClashIdsRef.current.clear();
    dismissedCutInIdsRef.current.clear();
    dismissedBannerIdsRef.current.clear();
  }, []);

  const markDismissedId = (ref: React.MutableRefObject<Set<string>>, id: string): boolean => {
    if (!id) return true;
    if (ref.current.has(id)) return false;
    ref.current.add(id);
    if (ref.current.size > 64) {
      const oldest = ref.current.values().next().value;
      if (oldest) ref.current.delete(oldest);
    }
    return true;
  };

  const dismissClash = useCallback(() => {
    const cur = activeClashRef.current;
    if (!cur || !markDismissedId(dismissedClashIdsRef, cur.id ?? '')) return;
    setClashQueue((prev) => (prev[0]?.id === cur.id ? prev.slice(1) : prev));
  }, []);

  const dismissCutIn = useCallback(() => {
    const cur = activeCutInRef.current;
    if (!cur || !markDismissedId(dismissedCutInIdsRef, cur.id ?? '')) return;
    setCutInQueue((prev) => (prev[0]?.id === cur.id ? prev.slice(1) : prev));
  }, []);

  const dismissBanner = useCallback(() => {
    const cur = activeBannerRef.current;
    if (!cur || !markDismissedId(dismissedBannerIdsRef, cur.id ?? '')) return;
    setBannerQueue((prev) => (prev[0]?.id === cur.id ? prev.slice(1) : prev));
  }, []);

  useEffect(() => {
    const allowDebugHooks =
      import.meta.env.DEV ||
      (typeof window !== 'undefined' &&
        (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost'));
    if (!allowDebugHooks || typeof window === 'undefined') return;
    type HyperscaleGoddessId = 'APP-GOD-1' | 'MIC-GOD-1' | 'ALP-GOD-1' | 'MET-GOD-1' | 'NIV-GOD-1';
    const GODDESS_FALLBACKS: Readonly<
      Record<HyperscaleGoddessId, { name: string; faction: BattleClashData['defender']['faction'] }>
    > = {
      'APP-GOD-1': { name: 'Appla', faction: 'Appla' },
      'MIC-GOD-1': { name: 'Micro', faction: 'Micro' },
      'ALP-GOD-1': { name: 'Alpha', faction: 'Alpha' },
      'MET-GOD-1': { name: 'Metty', faction: 'Metty' },
      'NIV-GOD-1': { name: 'Nivi', faction: 'Nivi' },
    };

    const win = window as unknown as { __NASDAQIA_DEBUG__?: Record<string, unknown> };
    const prev =
      win.__NASDAQIA_DEBUG__ && typeof win.__NASDAQIA_DEBUG__ === 'object'
        ? win.__NASDAQIA_DEBUG__
        : {};

    win.__NASDAQIA_DEBUG__ = {
      ...prev,
      triggerBattleClash: (clashData: BattleClashData) => {
        enqueueClash(clashData);
      },
      getSpriteIndex: (): SpriteIndex | null => spriteIndex,
      triggerHyperscaleHitTest: (
        defId: HyperscaleGoddessId,
        opts?: { isHit?: boolean; damage?: number }
      ): BattleClashData | null => {
        const fallback = GODDESS_FALLBACKS[defId];
        if (!fallback) return null;
        const goddessDef = data?.goddesses.goddesses.find((g) => g.id === defId);
        const atkDefId = defId === 'APP-GOD-1' ? 'NIV-SOL-3' : 'APP-SOL-3';
        const atkDef = data?.units.units.find((u) => u.id === atkDefId);
        const isHit = opts?.isHit ?? true;
        const damage = isHit ? (opts?.damage ?? 12) : 0;
        const maxHp = goddessDef?.hyperscale_stats.hp ?? 75;
        const hpBefore = maxHp;
        const hpAfter = isHit ? Math.max(1, hpBefore - damage) : hpBefore;
        const mapId = 'medium_ipo_trading_floor';
        const theme = mapThemes?.maps[normalizeMapId(mapId)] ?? null;

        const clashData: BattleClashData = {
          id: `debug_hs_hit_${defId}_${isHit ? 'hit' : 'miss'}_${theaterSeqRef.current++}`,
          attacker: {
            id: `debug_atk_${atkDefId}`,
            defId: atkDefId,
            name: atkDef?.name ?? (atkDefId === 'NIV-SOL-3' ? 'CUDA Striker' : 'Genius Guard'),
            owner: 'p1',
            faction: atkDef?.faction ?? (atkDefId === 'NIV-SOL-3' ? 'Nivi' : 'Appla'),
            unitClass: atkDef?.class ?? 'Soldier',
            idleSprite: rawSpritePath(spriteIndex, atkDefId, 'idle') ?? '',
            attackSprite: rawSpritePath(spriteIndex, atkDefId, 'attack') ?? null,
            isHyperscale: false,
            hpBefore: atkDef?.hp ?? 28,
            hpAfter: atkDef?.hp ?? 28,
            maxHp: atkDef?.hp ?? 28,
            baseModels: atkDef?.models ?? 3,
            atk: atkDef?.atk ?? 14,
            def: atkDef?.def ?? 7,
            isLarge: false,
            isElite: true,
            traits: atkDef?.traits ?? [],
          },
          defender: {
            id: `debug_def_${defId}`,
            defId,
            name: goddessDef?.name ?? fallback.name,
            owner: 'p2',
            faction: goddessDef?.faction ?? fallback.faction,
            unitClass: 'Goddess',
            idleSprite: rawSpritePath(spriteIndex, defId, 'hyperscaleIdle') ?? '',
            reactionSprite: rawSpritePath(spriteIndex, defId, 'hyperscaleReaction') ?? null,
            isHyperscale: true,
            hpBefore,
            hpAfter,
            maxHp,
            baseModels: 1,
            atk: goddessDef?.hyperscale_stats.atk ?? 16,
            def: goddessDef?.hyperscale_stats.def ?? 11,
            isLarge: false,
            isElite: true,
            traits: [],
          },
          damage,
          hitPct: 85,
          critPct: 12,
          isHit,
          isCrit: false,
          isTrueDamage: false,
          isLethal: false,
          weaponClass: 'melee',
          attackLabel: 'MELEE',
          distance: 1,
          terrainType: 'exchange_point',
          terrainName: 'Trading Floor',
          terrainDefBonus: 0,
          mapId,
          mapBackdrop: theme?.dayBackdrop,
          isNight: false,
          shieldMitigated: false,
          armorPiercing: false,
          closingBellActive: false,
          modifiers: [],
        };

        enqueueClash(clashData);
        return clashData;
      },
      triggerHumanHitTest: (
        defId: HyperscaleGoddessId,
        opts?: { isHit?: boolean; damage?: number }
      ): BattleClashData | null => {
        const fallback = GODDESS_FALLBACKS[defId];
        if (!fallback) return null;
        const goddessDef = data?.goddesses.goddesses.find((g) => g.id === defId);
        const atkDefId = defId === 'APP-GOD-1' ? 'NIV-SOL-3' : 'APP-SOL-3';
        const atkDef = data?.units.units.find((u) => u.id === atkDefId);
        const isHit = opts?.isHit ?? true;
        const damage = isHit ? (opts?.damage ?? 12) : 0;
        const maxHp = goddessDef?.human_stats.hp ?? 50;
        const hpBefore = maxHp;
        const hpAfter = isHit ? Math.max(1, hpBefore - damage) : hpBefore;
        const mapId = 'medium_ipo_trading_floor';
        const theme = mapThemes?.maps[normalizeMapId(mapId)] ?? null;

        const clashData: BattleClashData = {
          id: `debug_human_hit_${defId}_${isHit ? 'hit' : 'miss'}_${theaterSeqRef.current++}`,
          attacker: {
            id: `debug_atk_${atkDefId}`,
            defId: atkDefId,
            name: atkDef?.name ?? (atkDefId === 'NIV-SOL-3' ? 'CUDA Striker' : 'Genius Guard'),
            owner: 'p1',
            faction: atkDef?.faction ?? (atkDefId === 'NIV-SOL-3' ? 'Nivi' : 'Appla'),
            unitClass: atkDef?.class ?? 'Soldier',
            idleSprite: rawSpritePath(spriteIndex, atkDefId, 'idle') ?? '',
            attackSprite: rawSpritePath(spriteIndex, atkDefId, 'attack') ?? null,
            isHyperscale: false,
            hpBefore: atkDef?.hp ?? 28,
            hpAfter: atkDef?.hp ?? 28,
            maxHp: atkDef?.hp ?? 28,
            baseModels: atkDef?.models ?? 3,
            atk: atkDef?.atk ?? 14,
            def: atkDef?.def ?? 7,
            isLarge: false,
            isElite: true,
            traits: atkDef?.traits ?? [],
          },
          defender: {
            id: `debug_def_${defId}`,
            defId,
            name: goddessDef?.name ?? fallback.name,
            owner: 'p2',
            faction: goddessDef?.faction ?? fallback.faction,
            unitClass: 'Goddess',
            idleSprite: rawSpritePath(spriteIndex, defId, 'idle') ?? '',
            reactionSprite: rawSpritePath(spriteIndex, defId, 'reaction') ?? null,
            isHyperscale: false,
            hpBefore,
            hpAfter,
            maxHp,
            baseModels: 1,
            atk: goddessDef?.human_stats.atk ?? 12,
            def: goddessDef?.human_stats.def ?? 8,
            isLarge: false,
            isElite: true,
            traits: [],
          },
          damage,
          hitPct: 85,
          critPct: 12,
          isHit,
          isCrit: false,
          isTrueDamage: false,
          isLethal: false,
          weaponClass: 'melee',
          attackLabel: 'MELEE',
          distance: 1,
          terrainType: 'exchange_point',
          terrainName: 'Trading Floor',
          terrainDefBonus: 0,
          mapId,
          mapBackdrop: theme?.dayBackdrop,
          isNight: false,
          shieldMitigated: false,
          armorPiercing: false,
          closingBellActive: false,
          modifiers: [],
        };

        enqueueClash(clashData);
        return clashData;
      },
      triggerHyperscaleAttackTest: (
        defId: HyperscaleGoddessId,
        opts?: { isHyperscale?: boolean; isHit?: boolean; damage?: number }
      ): BattleClashData | null => {
        const fallback = GODDESS_FALLBACKS[defId];
        if (!fallback) return null;
        const goddessDef = data?.goddesses.goddesses.find((g) => g.id === defId);
        const isHyperscale = opts?.isHyperscale ?? true;
        const targetDefId = defId === 'APP-GOD-1' ? 'NIV-SOL-3' : 'APP-SOL-3';
        const targetDef = data?.units.units.find((u) => u.id === targetDefId);
        const isHit = opts?.isHit ?? true;
        const damage = isHit ? (opts?.damage ?? 16) : 0;
        const atkStats = isHyperscale ? goddessDef?.hyperscale_stats : goddessDef?.human_stats;
        const atkMaxHp = atkStats?.hp ?? (isHyperscale ? 75 : 50);
        const defMaxHp = targetDef?.hp ?? 28;
        const defHpBefore = defMaxHp;
        const defHpAfter = isHit ? Math.max(1, defHpBefore - damage) : defHpBefore;
        const mapId = 'medium_ipo_trading_floor';
        const theme = mapThemes?.maps[normalizeMapId(mapId)] ?? null;

        const clashData: BattleClashData = {
          id: `debug_${isHyperscale ? 'hs' : 'human'}_atk_${defId}_${isHit ? 'hit' : 'miss'}_${theaterSeqRef.current++}`,
          attacker: {
            id: `debug_atk_${defId}`,
            defId,
            name: goddessDef?.name ?? fallback.name,
            owner: 'p1',
            faction: goddessDef?.faction ?? fallback.faction,
            unitClass: 'Goddess',
            idleSprite: rawSpritePath(spriteIndex, defId, isHyperscale ? 'hyperscaleIdle' : 'idle') ?? '',
            attackSprite: rawSpritePath(spriteIndex, defId, isHyperscale ? 'hyperscaleAttack' : 'attack') ?? null,
            isHyperscale,
            hpBefore: atkMaxHp,
            hpAfter: atkMaxHp,
            maxHp: atkMaxHp,
            baseModels: 1,
            atk: atkStats?.atk ?? (isHyperscale ? 16 : 12),
            def: atkStats?.def ?? (isHyperscale ? 11 : 8),
            isLarge: false,
            isElite: true,
            traits: [],
          },
          defender: {
            id: `debug_def_${targetDefId}`,
            defId: targetDefId,
            name: targetDef?.name ?? (targetDefId === 'NIV-SOL-3' ? 'CUDA Striker' : 'Genius Guard'),
            owner: 'p2',
            faction: targetDef?.faction ?? (targetDefId === 'NIV-SOL-3' ? 'Nivi' : 'Appla'),
            unitClass: targetDef?.class ?? 'Soldier',
            idleSprite: rawSpritePath(spriteIndex, targetDefId, 'idle') ?? '',
            reactionSprite: rawSpritePath(spriteIndex, targetDefId, 'reaction') ?? null,
            isHyperscale: false,
            hpBefore: defHpBefore,
            hpAfter: defHpAfter,
            maxHp: defMaxHp,
            baseModels: targetDef?.models ?? 3,
            atk: targetDef?.atk ?? 14,
            def: targetDef?.def ?? 7,
            isLarge: false,
            isElite: true,
            traits: targetDef?.traits ?? [],
          },
          damage,
          hitPct: 88,
          critPct: 14,
          isHit,
          isCrit: false,
          isTrueDamage: false,
          isLethal: false,
          weaponClass: 'melee',
          attackLabel: 'MELEE',
          distance: 1,
          terrainType: 'exchange_point',
          terrainName: 'Trading Floor',
          terrainDefBonus: 0,
          mapId,
          mapBackdrop: theme?.dayBackdrop,
          isNight: false,
          shieldMitigated: false,
          armorPiercing: false,
          closingBellActive: false,
          modifiers: [],
        };

        enqueueClash(clashData);
        return clashData;
      },
      triggerSquadModelDropTest: (
        defId: string,
        opts?: {
          atkDefId?: string;
          atkHp?: number;
          defHpBefore?: number;
          damage?: number;
          isHit?: boolean;
        }
      ): BattleClashData | null => {
        const defUnitDef = data?.units.units.find((u) => u.id === defId);
        if (!defUnitDef) return null;
        const atkDefId = opts?.atkDefId ?? (defUnitDef.faction === 'Appla' ? 'NIV-SOL-3' : 'APP-SOL-3');
        const atkUnitDef = data?.units.units.find((u) => u.id === atkDefId);
        const atkMaxHp = atkUnitDef?.hp ?? 28;
        const atkBaseModels = atkUnitDef?.models ?? 3;
        const atkHp = Math.max(1, Math.min(atkMaxHp, Math.round(opts?.atkHp ?? atkMaxHp)));
        const atkModelInfo = getSquadModelInfo({ hp: atkHp, maxHp: atkMaxHp, baseModels: atkBaseModels });
        const atkBaseAtk = atkUnitDef?.atk ?? 14;
        const atkEffAtk = Math.round(atkBaseAtk * atkModelInfo.atkMultiplier);

        const defMaxHp = defUnitDef.hp;
        const defBaseModels = defUnitDef.models;
        const defHpBefore = Math.max(1, Math.min(defMaxHp, Math.round(opts?.defHpBefore ?? defMaxHp)));
        const isHit = opts?.isHit ?? true;
        const defaultDropDmg =
          defBaseModels === 3
            ? Math.max(1, defHpBefore - Math.max(1, Math.ceil(defMaxHp * 0.67) - 1))
            : Math.max(1, defHpBefore - Math.max(1, Math.ceil(defMaxHp * 0.51) - 1));
        const damage = isHit ? (opts?.damage ?? defaultDropDmg) : 0;
        const defHpAfter = isHit ? Math.max(0, defHpBefore - damage) : defHpBefore;
        const defModelBefore = getSquadModelInfo({ hp: defHpBefore, maxHp: defMaxHp, baseModels: defBaseModels });
        const defModelAfter = getSquadModelInfo({ hp: defHpAfter, maxHp: defMaxHp, baseModels: defBaseModels });
        const defModelDropped = defModelAfter.models > 0 && defModelAfter.models < defModelBefore.models;
        const defBaseAtk = defUnitDef.atk;
        const defEffAtk = Math.round(defBaseAtk * defModelBefore.atkMultiplier);

        const mapId = 'medium_ipo_trading_floor';
        const theme = mapThemes?.maps[normalizeMapId(mapId)] ?? null;

        const clashData: BattleClashData = {
          id: `debug_model_drop_${defId}_${defModelBefore.models}to${defModelAfter.models}_${theaterSeqRef.current++}`,
          attacker: {
            id: `debug_atk_${atkDefId}`,
            defId: atkDefId,
            name: atkUnitDef?.name ?? (atkDefId === 'NIV-SOL-3' ? 'CUDA Striker' : 'Genius Guard'),
            owner: 'p1',
            faction: atkUnitDef?.faction ?? (atkDefId === 'NIV-SOL-3' ? 'Nivi' : 'Appla'),
            unitClass: atkUnitDef?.class ?? 'Soldier',
            idleSprite:
              resolveModelSpritePath(spriteIndex, atkDefId, 'idle', {
                isHyperscale: false,
                liveModels: atkModelInfo.models,
                baseModels: atkBaseModels,
              }) ?? '',
            attackSprite:
              resolveModelSpritePath(spriteIndex, atkDefId, 'attack', {
                isHyperscale: false,
                liveModels: atkModelInfo.models,
                baseModels: atkBaseModels,
              }) ?? null,
            isHyperscale: false,
            hpBefore: atkHp,
            hpAfter: atkHp,
            maxHp: atkMaxHp,
            baseModels: atkBaseModels,
            atk: atkEffAtk,
            baseAtk: atkBaseAtk,
            effectiveAtk: atkEffAtk,
            atkMultiplier: atkModelInfo.atkMultiplier,
            def: atkUnitDef?.def ?? 7,
            isLarge: false,
            isElite: atkUnitDef?.tier === 'Elite',
            traits: atkUnitDef?.traits ?? [],
          },
          defender: {
            id: `debug_def_${defId}`,
            defId,
            name: defUnitDef.name,
            owner: 'p2',
            faction: defUnitDef.faction,
            unitClass: defUnitDef.class,
            idleSprite:
              resolveModelSpritePath(spriteIndex, defId, 'idle', {
                isHyperscale: false,
                liveModels: defModelBefore.models,
                baseModels: defBaseModels,
              }) ?? '',
            reactionSprite:
              resolveModelSpritePath(spriteIndex, defId, 'reaction', {
                isHyperscale: false,
                liveModels: defModelBefore.models,
                baseModels: defBaseModels,
              }) ?? null,
            afterIdleSprite: defModelDropped
              ? (resolveModelSpritePath(spriteIndex, defId, 'idle', {
                  isHyperscale: false,
                  liveModels: defModelAfter.models,
                  baseModels: defBaseModels,
                }) ?? null)
              : null,
            afterReactionSprite: defModelDropped
              ? (resolveModelSpritePath(spriteIndex, defId, 'reaction', {
                  isHyperscale: false,
                  liveModels: defModelAfter.models,
                  baseModels: defBaseModels,
                }) ?? null)
              : null,
            isHyperscale: false,
            hpBefore: defHpBefore,
            hpAfter: defHpAfter,
            maxHp: defMaxHp,
            baseModels: defBaseModels,
            atk: defEffAtk,
            baseAtk: defBaseAtk,
            effectiveAtk: defEffAtk,
            atkMultiplier: defModelBefore.atkMultiplier,
            def: defUnitDef.def,
            isLarge: false,
            isElite: defUnitDef.tier === 'Elite',
            traits: defUnitDef.traits,
          },
          damage,
          hitPct: 88,
          critPct: 12,
          isHit,
          isCrit: false,
          isTrueDamage: false,
          isLethal: isHit && defHpAfter <= 0,
          weaponClass: 'melee',
          attackLabel: 'MELEE',
          distance: 1,
          terrainType: 'exchange_point',
          terrainName: 'Trading Floor',
          terrainDefBonus: 0,
          mapId,
          mapBackdrop: theme?.dayBackdrop,
          isNight: false,
          shieldMitigated: false,
          armorPiercing: false,
          closingBellActive: false,
          modifiers: [],
        };

        enqueueClash(clashData);
        return clashData;
      },
      setUnitHpForTest: (unitId: string, hp: number): boolean => {
        const cur = gameStateRef.current;
        if (!cur || !cur.units[unitId]) return false;
        const unit = cur.units[unitId];
        const clampedHp = Math.max(0, Math.min(unit.maxHp, Math.round(hp)));
        const nextState: GameState = {
          ...cur,
          units: {
            ...cur.units,
            [unitId]: {
              ...unit,
              hp: clampedHp,
              alive: clampedHp > 0,
            },
          },
        };
        gameStateRef.current = nextState;
        setGameState(nextState);
        return true;
      },
      setMockAccountForTest: (
        opts: { signedIn: boolean; handle?: string; handleLocked?: boolean } | null
      ): boolean => {
        if (!opts || !opts.signedIn) {
          authUserRef.current = null;
          hasCustomHandleRef.current = false;
          setAuthUser(null);
          setAuthLoading(false);
          setHandleLocked(false);
          setNeedsHandleSetup(false);
          return true;
        }
        const mockUser: AuthUserSummary = {
          uid: '__mock_test_uid__',
          email: 'qa-trader@nasdaqia.test',
          displayName: opts.handle ?? 'NewTrader',
          photoURL: null,
        };
        const nextHandle = sanitizeTraderHandle(opts.handle ?? 'NewTrader');
        const locked = Boolean(opts.handleLocked);
        authUserRef.current = mockUser;
        traderHandleRef.current = nextHandle;
        hasCustomHandleRef.current = locked;
        setAuthUser(mockUser);
        setAuthLoading(false);
        setAuthError(null);
        setTraderHandle(nextHandle);
        setHandleLocked(locked);
        setNeedsHandleSetup(!locked);
        return true;
      },
    };
  }, [data, enqueueClash, mapThemes, spriteIndex]);

  const [boardEvents, setBoardEvents] = useState<BoardVisualEvent[]>([]);
  const boardEventSeqRef = useRef(1);

  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const [onlineRoomCode, setOnlineRoomCode] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastsRef = useRef<ToastItem[]>(toasts);
  toastsRef.current = toasts;
  const toastSeqRef = useRef(1);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const dailyChallengeRef = useRef<DailyChallenge | null>(null);

  const clearToasts = useCallback(() => {
    for (const timerId of toastTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    toastTimersRef.current.clear();
    toastsRef.current = [];
    setToasts([]);
  }, []);

  useEffect(() => {
    return () => {
      for (const timerId of toastTimersRef.current.values()) {
        window.clearTimeout(timerId);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  const pushToast = useCallback((text: string, kind: ToastItem['kind'] = 'info') => {
    const cleanText = text.trim();
    if (!cleanText) return;
    const id = toastSeqRef.current++;

    // Perform timer cleanup outside React state updater (SN-18)
    const prev = toastsRef.current;
    const kept: ToastItem[] = [];
    for (const t of prev) {
      if (t.text === cleanText && t.kind === kind) {
        const oldTimer = toastTimersRef.current.get(t.id);
        if (oldTimer !== undefined) {
          window.clearTimeout(oldTimer);
          toastTimersRef.current.delete(t.id);
        }
      } else {
        kept.push(t);
      }
    }
    const overflowCount = Math.max(0, kept.length - 2);
    for (let i = 0; i < overflowCount; i++) {
      const evicted = kept[i];
      const evictedTimer = toastTimersRef.current.get(evicted.id);
      if (evictedTimer !== undefined) {
        window.clearTimeout(evictedTimer);
        toastTimersRef.current.delete(evicted.id);
      }
    }
    const nextToasts = [...kept.slice(-2), { id, text: cleanText, kind }];
    toastsRef.current = nextToasts;
    setToasts(nextToasts);

    const timerId = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((cur) => {
        const filtered = cur.filter((t) => t.id !== id);
        toastsRef.current = filtered;
        return filtered;
      });
    }, 2900);
    toastTimersRef.current.set(id, timerId);
  }, []);

  // --- Firebase Auth, Cross-Device Cloud Sync & Global Leaderboards (v1.8, lazy-loaded for PF-01/PF-12) ---
  const buildLeaderboardEntryInput = useCallback(
    (opts: {
      uid: string;
      handle: string;
      rank: PlayerRankState;
      career: PlayerCareerStats;
    }) => {
      const cfg = rankingConfigRef.current;
      const paperBadge = getRankBadgeMeta(opts.rank.paper, 'paper', cfg);
      const tradingBadge = getRankBadgeMeta(opts.rank.trading, 'trading', cfg);
      return {
        uid: opts.uid,
        traderHandle: sanitizeTraderHandle(opts.handle),
        paperShares: opts.rank.paper.shares,
        paperTierId: paperBadge.tierId,
        paperWins: opts.rank.paper.wins,
        paperLosses: opts.rank.paper.losses,
        paperGames: opts.rank.paper.gamesPlayed,
        paperStreak: opts.rank.paper.streak,
        tradingShares: opts.rank.trading.shares,
        tradingTierId: tradingBadge.tierId,
        tradingInPlacement: tradingBadge.inPlacement,
        tradingWins: opts.rank.trading.wins,
        tradingLosses: opts.rank.trading.losses,
        tradingGames: opts.rank.trading.gamesPlayed,
        tradingStreak: opts.rank.trading.streak,
        favoriteGoddess: getFavoriteGoddess(opts.career),
        totalMatches: opts.career.totalMatches,
      };
    },
    []
  );

  const syncCloudProgress = useCallback(
    async (opts: {
      user: AuthUserSummary;
      rank: PlayerRankState;
      career: PlayerCareerStats;
      handle: string;
      hasCustomHandle: boolean;
      armies?: readonly SavedArmy[];
      createIfMissing?: boolean;
    }): Promise<void> => {
      const { user, rank, career, handle, hasCustomHandle } = opts;
      const armiesList = opts.armies ?? loadSavedArmies();
      const safeHandle = sanitizeTraderHandle(handle);
      const fb = await loadFirebase();

      await fb.saveCloudProfile(
        user.uid,
        {
          uid: user.uid,
          email: user.email ?? '',
          traderHandle: safeHandle,
          hasCustomHandle,
          rankStateJson: JSON.stringify(rank),
          careerStatsJson: JSON.stringify(career),
          savedArmiesJson: JSON.stringify(armiesList),
        },
        opts.createIfMissing ?? true
      );

      await fb.syncLeaderboardEntry(
        user.uid,
        buildLeaderboardEntryInput({ uid: user.uid, handle: safeHandle, rank, career })
      );
    },
    [buildLeaderboardEntryInput]
  );

  const refreshLeaderboards = useCallback(async (): Promise<void> => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const fb = await loadFirebase();
      const [paper, trading] = await Promise.all([
        fb.fetchTopLeaderboard('paper', 50),
        fb.fetchTopLeaderboard('trading', 50),
      ]);
      setLeaderboardPaper(paper);
      setLeaderboardTrading(trading);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load leaderboards.';
      setLeaderboardError(msg);
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const reconcilePendingTradingClaims = useCallback(
    async (user: AuthUserSummary): Promise<void> => {
      const pending = loadPendingTradingClaims().filter((c) => c.uid === user.uid);
      if (pending.length === 0) return;
      try {
        const fb = await loadFirebase();
        let anyClaimed = false;
        for (const item of pending) {
          try {
            const ticket = await fb.fetchRankedTicket(item.ticketId);
            if (!ticket || ticket.status === 'cancelled' || ticket.status === 'disputed') {
              removePendingTradingClaim(item.ticketId);
              continue;
            }
            if (ticket.status === 'completed') {
              const ok = await fb.claimTradingLeaderboardUpdate({
                uid: user.uid,
                ticketId: item.ticketId,
                role: item.role,
                entryInput: buildLeaderboardEntryInput({
                  uid: user.uid,
                  handle: traderHandleRef.current,
                  rank: rankStateRef.current,
                  career: careerStatsRef.current,
                }),
              });
              if (ok) {
                removePendingTradingClaim(item.ticketId);
                anyClaimed = true;
              }
            }
          } catch {
            // Keep pending for next reconciliation attempt
          }
        }
        if (anyClaimed) {
          void refreshLeaderboards();
        }
      } catch {
        // Non-fatal
      }
    },
    [buildLeaderboardEntryInput, refreshLeaderboards]
  );

  const stopRankedQueueTimer = useCallback(() => {
    if (rankedQueueTimerRef.current !== null) {
      window.clearInterval(rankedQueueTimerRef.current);
      rankedQueueTimerRef.current = null;
    }
  }, []);

  const detachNetTransportListeners = useCallback(() => {
    for (const unsub of netTransportUnsubsRef.current) {
      try {
        unsub();
      } catch {
        // Ignore teardown errors
      }
    }
    netTransportUnsubsRef.current = [];
  }, []);

  const cancelRankedOnlineQueue = useCallback(async (): Promise<void> => {
    stopRankedQueueTimer();
    const handle = rankedQueueHandleRef.current;
    rankedQueueHandleRef.current = null;
    if (handle) {
      try {
        await handle.cancel();
      } catch {
        // Best-effort ticket cancellation
      }
    }
    detachNetTransportListeners();
    if (rankedTransportRef.current) {
      try {
        rankedTransportRef.current.disconnect();
      } catch {
        // Best-effort PeerJS teardown
      }
      rankedTransportRef.current = null;
    }
    activeNetTransportRef.current = null;
    rankedOnlineMatchRef.current = null;
    setRankedQueueState(IDLE_RANKED_QUEUE_STATE);
  }, [detachNetTransportListeners, stopRankedQueueTimer]);

  useEffect(() => {
    return () => {
      stopRankedQueueTimer();
      detachNetTransportListeners();
      if (pendingTicketUnsubRef.current) {
        pendingTicketUnsubRef.current();
        pendingTicketUnsubRef.current = null;
      }
      const handle = rankedQueueHandleRef.current;
      rankedQueueHandleRef.current = null;
      if (handle) {
        void handle.cancel().catch(() => {});
      }
      if (rankedTransportRef.current) {
        try {
          rankedTransportRef.current.disconnect();
        } catch {
          // Ignore unmount teardown errors
        }
        rankedTransportRef.current = null;
      }
      activeNetTransportRef.current = null;
      if (firebaseAuthUnsubRef.current) {
        firebaseAuthUnsubRef.current();
        firebaseAuthUnsubRef.current = null;
      }
    };
  }, [detachNetTransportListeners, stopRankedQueueTimer]);

  const ensureFirebaseAuthInit = useCallback(() => {
    if (firebaseAuthStartedRef.current) return;
    firebaseAuthStartedRef.current = true;
    let alive = true;
    setAuthLoading(true);

    void loadFirebase()
      .then((fb) => {
        if (!alive) return;
        const unsubscribe = fb.subscribeToAuthState((fbUser) => {
          const seq = ++authSyncSeqRef.current;
          if (!fbUser) {
            authUserRef.current = null;
            hasCustomHandleRef.current = false;
            cloudProfileHydratedRef.current = false;
            setAuthUser(null);
            setAuthLoading(false);
            setHandleLocked(false);
            setNeedsHandleSetup(false);
            return;
          }

          const summary: AuthUserSummary = {
            uid: fbUser.uid,
            email: fbUser.email ?? null,
            displayName: fbUser.displayName ?? null,
            photoURL: fbUser.photoURL ?? null,
          };
          authUserRef.current = summary;
          cloudProfileHydratedRef.current = false;
          setAuthUser(summary);
          setAuthError(null);
          setAuthPopupFallbackUrl(null);
          setAuthLoading(false);

          void (async () => {
            void fb
              .fetchActiveSeasonalEvent(fb.db)
              .then((ev) => {
                if (alive) setActiveSeasonalEvent(ev);
              })
              .catch(() => {});

            try {
              const cloud = await fb.fetchCloudProfile(summary.uid);
              if (!alive || authSyncSeqRef.current !== seq) return;

              const cfg = rankingConfigRef.current;
              const localRank = ensureCurrentQuarterSeason(rankStateRef.current, new Date(), cfg).state;
              const cloudRank = cloud ? parseCloudRankState(cloud.rankStateJson, cfg) : null;
              const mergedRank = cloudRank
                ? ensureCurrentQuarterSeason(mergeRankStates(localRank, cloudRank), new Date(), cfg).state
                : localRank;

              const localCareer = careerStatsRef.current;
              const cloudCareer = cloud ? parseCloudCareerStats(cloud.careerStatsJson) : null;
              const mergedCareer = cloudCareer
                ? mergeCareerStats(localCareer, cloudCareer)
                : localCareer;

              const cloudArmies = cloud ? parseSavedArmiesJson(cloud.savedArmiesJson) : [];
              const mergedArmies = mergeAndPersistSavedArmies(cloudArmies);
              setSavedArmies(mergedArmies);

              rankStateRef.current = mergedRank;
              setRankState(mergedRank);
              saveRankState(mergedRank);

              careerStatsRef.current = mergedCareer;
              setCareerStats(mergedCareer);
              saveCareerStats(mergedCareer);

              const hasCustom = Boolean(cloud?.hasCustomHandle);
              const resolvedHandle =
                hasCustom && cloud
                  ? sanitizeTraderHandle(cloud.traderHandle)
                  : sanitizeTraderHandle(summary.displayName || cloud?.traderHandle || 'Trader');

              traderHandleRef.current = resolvedHandle;
              hasCustomHandleRef.current = hasCustom;
              cloudProfileHydratedRef.current = true;
              setTraderHandle(resolvedHandle);
              saveLocalTraderHandle(resolvedHandle);
              setHandleLocked(hasCustom);
              setNeedsHandleSetup(!hasCustom);

              await syncCloudProgress({
                user: summary,
                rank: mergedRank,
                career: mergedCareer,
                handle: resolvedHandle,
                hasCustomHandle: hasCustom,
                armies: mergedArmies,
                createIfMissing: true,
              });

              if (!alive || authSyncSeqRef.current !== seq) return;
              void reconcilePendingTradingClaims(summary);
              void refreshLeaderboards();
            } catch (err) {
              cloudProfileHydratedRef.current = true;
              if (!alive || authSyncSeqRef.current !== seq) return;
              const msg = err instanceof Error ? err.message : 'Cloud profile sync failed.';
              setAuthError(msg);
              pushToast('Cloud sync unavailable — playing with local profile.', 'warn');
            }
          })();
        });
        firebaseAuthUnsubRef.current = () => {
          alive = false;
          unsubscribe();
        };
      })
      .catch(() => {
        setAuthLoading(false);
      });
  }, [pushToast, reconcilePendingTradingClaims, refreshLeaderboards, syncCloudProgress]);

  // Defer Firebase SDK dynamic import strictly until Enter Exchange or cloud modal interaction (PF-01 / PF-12)
  useEffect(() => {
    if (hasEnteredExchange || accountModalOpen || rankingsModalOpen || rankedPlaylistModalTrack !== null) {
      ensureFirebaseAuthInit();
    }
  }, [
    accountModalOpen,
    ensureFirebaseAuthInit,
    hasEnteredExchange,
    rankedPlaylistModalTrack,
    rankingsModalOpen,
  ]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    ensureFirebaseAuthInit();
    setAuthError(null);
    setAuthPopupFallbackUrl(null);
    try {
      const fb = await loadFirebase();
      const res = await fb.signInWithGooglePopup();
      if (res.user) {
        const summary: AuthUserSummary = {
          uid: res.user.uid,
          email: res.user.email ?? null,
          displayName: res.user.displayName ?? null,
          photoURL: res.user.photoURL ?? null,
        };
        authUserRef.current = summary;
        setAuthUser(summary);
        setAuthLoading(false);
        return true;
      }
      if (res.error) {
        setAuthError(res.error);
        pushToast(res.error, 'warn');
      }
      if (res.needsStandaloneLink && res.standaloneUrl) {
        setAuthPopupFallbackUrl(res.standaloneUrl);
      }
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      setAuthError(msg);
      pushToast(msg, 'error');
      return false;
    }
  }, [ensureFirebaseAuthInit, pushToast]);

  const signOutUser = useCallback(async (): Promise<void> => {
    await cancelRankedOnlineQueue();
    try {
      const fb = await loadFirebase();
      await fb.signOutFirebase();
      authUserRef.current = null;
      hasCustomHandleRef.current = false;
      cloudProfileHydratedRef.current = false;
      setAuthUser(null);
      setAuthError(null);
      setAuthPopupFallbackUrl(null);
      setHandleLocked(false);
      setNeedsHandleSetup(false);
      pushToast('Signed out of Nasdaqia Cloud.', 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-out failed.';
      setAuthError(msg);
      pushToast(msg, 'error');
    }
  }, [cancelRankedOnlineQueue, pushToast]);

  const saveTraderHandle = useCallback(
    async (rawHandle: string): Promise<{ ok: boolean; error?: string }> => {
      if (hasCustomHandleRef.current) {
        return {
          ok: false,
          error: 'Your Trader Handle is permanently locked and cannot be changed.',
        };
      }

      const validation = validateTraderHandle(rawHandle);
      if (!validation.ok) {
        return { ok: false, error: validation.error };
      }

      const nextHandle = validation.handle;
      const user = authUserRef.current;

      // Signed-out users: update local handle without permanently locking (SN-05)
      if (!user) {
        traderHandleRef.current = nextHandle;
        setTraderHandle(nextHandle);
        saveLocalTraderHandle(nextHandle);
        pushToast(`Local Trader Handle set to @${nextHandle} (sign in to lock permanently).`, 'info');
        return { ok: true };
      }

      if (user.uid !== '__mock_test_uid__') {
        if (!cloudProfileHydratedRef.current) {
          return {
            ok: false,
            error: 'Cloud profile is still syncing — please wait a moment and try again.',
          };
        }

        const fb = await loadFirebase();
        // Step 1: Commit permanent handle lock to users_private/{uid} first (SN-05)
        try {
          await fb.saveCloudProfile(
            user.uid,
            {
              uid: user.uid,
              email: user.email ?? '',
              traderHandle: nextHandle,
              hasCustomHandle: true,
              rankStateJson: JSON.stringify(rankStateRef.current),
              careerStatsJson: JSON.stringify(careerStatsRef.current),
              savedArmiesJson: JSON.stringify(loadSavedArmies()),
            },
            true
          );
          setAuthError(null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to save handle to cloud.';
          setAuthError(msg);
          return { ok: false, error: msg };
        }

        // Lock local state immediately once saveCloudProfile succeeds (SN-05)
        traderHandleRef.current = nextHandle;
        hasCustomHandleRef.current = true;
        setTraderHandle(nextHandle);
        saveLocalTraderHandle(nextHandle);
        setHandleLocked(true);
        setNeedsHandleSetup(false);

        // Step 2: Best-effort leaderboard update (never rolls back permanent lock)
        try {
          await fb.syncLeaderboardEntry(
            user.uid,
            buildLeaderboardEntryInput({
              uid: user.uid,
              handle: nextHandle,
              rank: rankStateRef.current,
              career: careerStatsRef.current,
            })
          );
          void refreshLeaderboards();
        } catch {
          // Non-fatal: next sync will update leaderboard handle
        }

        pushToast(`Permanent Trader Handle locked: @${nextHandle}`, 'bull');
        return { ok: true };
      }

      // Mock QA test account path
      traderHandleRef.current = nextHandle;
      hasCustomHandleRef.current = true;
      setTraderHandle(nextHandle);
      saveLocalTraderHandle(nextHandle);
      setHandleLocked(true);
      setNeedsHandleSetup(false);
      pushToast(`Permanent Trader Handle locked: @${nextHandle}`, 'bull');
      return { ok: true };
    },
    [buildLeaderboardEntryInput, pushToast, refreshLeaderboards]
  );

  const syncSavedArmiesNow = useCallback(async (): Promise<void> => {
    const latest = loadSavedArmies();
    setSavedArmies(latest);
    const user = authUserRef.current;
    if (!user || !cloudProfileHydratedRef.current) return;
    try {
      await syncCloudProgress({
        user,
        rank: rankStateRef.current,
        career: careerStatsRef.current,
        handle: traderHandleRef.current,
        hasCustomHandle: hasCustomHandleRef.current,
        armies: latest,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync saved armies.';
      setAuthError(msg);
    }
  }, [syncCloudProgress]);

  // --- Bootstrap Canonical Data, Map Themes, Sprite Index, Market Feed & Audio ---
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [canonical, themesRes, spritesRes, market, rankCfgRes] = await Promise.all([
          loadCanonicalData(),
          fetch(assetUrl('data/map_themes.json')).then((r) => {
            if (!r.ok) throw new Error(`map_themes.json HTTP ${r.status}`);
            return r.json() as Promise<MapThemesFile>;
          }),
          fetch(assetUrl('data/sprite_index.json')).then((r) => {
            if (!r.ok) throw new Error(`sprite_index.json HTTP ${r.status}`);
            return r.json() as Promise<SpriteIndex>;
          }),
          loadMarketState({ readPrimary: readPrimaryMarketState }),
          fetch(assetUrl('data/ranking_tiers.json'))
            .then((r) => (r.ok ? (r.json() as Promise<RankingConfig>) : DEFAULT_RANKING_CONFIG))
            .catch(() => DEFAULT_RANKING_CONFIG),
          audioEngine.init().catch(() => {}),
        ]);

        if (!alive) return;
        setData(canonical);
        setMapThemes(themesRes);
        setSpriteIndex(spritesRes);
        setMarketFeed(market);
        lastMarketFetchAtRef.current = Date.now();
        if (rankCfgRes && Array.isArray(rankCfgRes.tiers) && rankCfgRes.tracks?.paper && rankCfgRes.tracks?.trading) {
          setRankingConfig(rankCfgRes);
        }

        // Parse shareable ?room=WXYZ query parameter (subpath & alphabet safe)
        if (typeof window !== 'undefined') {
          const room = parseRoomCodeFromUrl();
          if (room) {
            setOnlineRoomCode(room);
            setOnlineModalOpen(true);
          }
        }

        // Mark ready immediately after Wave 1 so startup is never blocked on map JSONs (PF-06)
        setReady(true);

        // Background Wave 2 preload of default + active limited-time boards
        const activeLimitedBoards = getActiveLimitedTimeBoards();
        void Promise.all([
          loadMap('medium_ipo_trading_floor').catch(() => null),
          ...activeLimitedBoards.map((b) => loadMap(b.mapId).catch(() => null)),
        ]).then((loadedMaps) => {
          if (!alive) return;
          const patch: Record<string, (typeof loadedMaps)[number] & object> = {};
          for (const m of loadedMaps) {
            if (m) patch[m.map_id] = m;
          }
          if (Object.keys(patch).length > 0) {
            setMapsById((prev) => ({ ...prev, ...patch }));
          }
        });
      } catch (err) {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();

    const unsubAudio = audioEngine.subscribe((snap) => {
      setAudioMuted(snap.muted);
    });

    return () => {
      alive = false;
      unsubAudio();
    };
  }, []);

  // Crossfade Main Menu lobby music when market state resolves or transitions Open <-> After-Hours.
  // Only swaps between the two lobby tracks so manual Jukebox picks are never interrupted.
  useEffect(() => {
    if (!hasEnteredExchange || screen !== 'title' || !marketFeed) return;
    const desiredTrack = resolveTitleLobbyMusicTrackId(marketFeed.state);
    const activeTrack = audioEngine.getStateSnapshot().currentTrackId;
    if (
      (activeTrack === TITLE_OPEN_MARKET_TRACK_ID ||
        activeTrack === TITLE_AFTER_HOURS_TRACK_ID) &&
      activeTrack !== desiredTrack
    ) {
      void audioEngine.playMusic(desiredTrack, { fadeMs: 650 });
    }
  }, [hasEnteredExchange, screen, marketFeed]);

  // Background market feed auto-refresh (never mutates active match's frozen lockedMarketState)
  // Mounts once via screenRef (SN-21)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    let alive = true;
    let inFlight = false;
    const VISIBILITY_THROTTLE_MS = 15 * 60 * 1000;
    const POLL_INTERVAL_MS = 30 * 60 * 1000;

    const refreshMarket = async () => {
      if (inFlight || !alive) return;
      inFlight = true;
      try {
        const fresh = await loadMarketState({ readPrimary: readPrimaryMarketState });
        if (!alive) return;
        lastMarketFetchAtRef.current = Date.now();
        setMarketFeed((prev) => {
          if (
            prev &&
            prev.state.updated_at_iso === fresh.state.updated_at_iso &&
            prev.status === fresh.status &&
            prev.statusLabel === fresh.statusLabel
          ) {
            return prev;
          }
          return fresh;
        });
      } finally {
        inFlight = false;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastMarketFetchAtRef.current >= VISIBILITY_THROTTLE_MS) {
        void refreshMarket();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && screenRef.current !== 'match') {
        void refreshMarket();
      }
    }, POLL_INTERVAL_MS);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(intervalId);
    };
  }, []);

  // --- Unified Responsive Class Resolver (.is-desktop / .is-mobile + QA flags) ---
  useEffect(() => {
    const syncViewport = () => {
      const mobile = resolveIsMobile(prefs.uiModeOverride);
      const land = window.innerWidth > window.innerHeight;
      setIsMobile(mobile);
      setIsLandscape(land);
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });

      const root = document.documentElement;
      root.classList.toggle('is-mobile', mobile);
      root.classList.toggle('is-desktop', !mobile);
      root.classList.toggle('is-landscape', land);
      root.classList.toggle('low-fx', prefs.lowFx);
      root.setAttribute('data-reduced-motion', String(prefs.reducedMotion));
      root.setAttribute('data-colorblind', String(prefs.colorblindAssist));
    };

    syncViewport();
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    const mqCoarse = window.matchMedia?.('(pointer: coarse)');
    const mqHover = window.matchMedia?.('(hover: none)');
    mqCoarse?.addEventListener?.('change', syncViewport);
    mqHover?.addEventListener?.('change', syncViewport);

    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      mqCoarse?.removeEventListener?.('change', syncViewport);
      mqHover?.removeEventListener?.('change', syncViewport);
    };
  }, [prefs.uiModeOverride, prefs.lowFx, prefs.reducedMotion, prefs.colorblindAssist]);

  const updatePrefs = useCallback((patch: Partial<UiPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      persistUiPrefs(next);
      return next;
    });
  }, []);

  const resetPrefsToDefaults = useCallback(() => {
    const defaults = { ...DEFAULT_UI_PREFS };
    persistUiPrefs(defaults);
    setPrefs(defaults);
  }, []);

  const cycleUiMode = useCallback(() => {
    audioEngine.playSfx('sfx_ui_click');
    setPrefs((prev) => {
      const nextMode: UiModeOverride =
        prev.uiModeOverride === 'auto'
          ? 'mobile'
          : prev.uiModeOverride === 'mobile'
            ? 'desktop'
            : 'auto';
      const next = { ...prev, uiModeOverride: nextMode };
      persistUiPrefs(next);
      return next;
    });
  }, []);

  const toggleMute = useCallback(() => {
    const muted = audioEngine.toggleMute();
    setAudioMuted(muted);
  }, []);

  const setCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPresetState(preset);
    audioEngine.playSfx('sfx_cam_switch');
  }, []);

  // Mutually exclusive drawers (side-effects kept outside state updater for SN-18)
  const openDrawer = useCallback((drawer: ActiveDrawer) => {
    const next = activeDrawerRef.current === drawer ? null : drawer;
    activeDrawerRef.current = next;
    setActiveDrawer(next);
    if (next !== null) {
      audioEngine.playSfx('sfx_ui_drawer_open');
      setUnitSheetState(0);
      if (hoveredTileRef.current !== null) {
        hoveredTileRef.current = null;
        setHoveredTileState(null);
        setHoveredScreenPos(null);
      }
    } else {
      audioEngine.playSfx('sfx_ui_drawer_close');
    }
  }, []);

  const closeAllDrawers = useCallback(() => {
    activeDrawerRef.current = null;
    setActiveDrawer(null);
    setHelpOpen(false);
  }, []);

  const ensureMapLoaded = useCallback(async (rawMapId: string): Promise<MapDef | null> => {
    const mapId = normalizeMapId(rawMapId);
    const cached = mapsByIdRef.current[mapId];
    if (cached) return cached;
    const existingPromise = inFlightMapsRef.current.get(mapId);
    if (existingPromise) return existingPromise;

    const promise = loadMap(mapId)
      .then((loaded) => {
        mapsByIdRef.current = { ...mapsByIdRef.current, [mapId]: loaded };
        setMapsById((prev) => ({ ...prev, [mapId]: loaded }));
        return loaded;
      })
      .catch(() => null)
      .finally(() => {
        inFlightMapsRef.current.delete(mapId);
      });
    inFlightMapsRef.current.set(mapId, promise);
    return promise;
  }, []);

  const setSetupConfig = useCallback((patch: Partial<MatchSetupConfig>) => {
    const normalizedPatch =
      typeof patch.mapId === 'string' ? { ...patch, mapId: normalizeMapId(patch.mapId) } : patch;
    setSetupConfigState((prev) => ({ ...prev, ...normalizedPatch }));
  }, []);

  const setHoveredTile = useCallback(
    (pos: GridPos | null, screenPos?: { x: number; y: number } | null) => {
      const prevTile = hoveredTileRef.current;
      const sameTile =
        (prevTile === null && pos === null) ||
        (prevTile !== null && pos !== null && prevTile.x === pos.x && prevTile.y === pos.y);
      if (sameTile) {
        // Skip per-pixel re-renders while cursor moves within the same tile
        return;
      }
      hoveredTileRef.current = pos;
      setHoveredTileState(pos);
      setHoveredScreenPos(
        pos && screenPos ? { x: Math.round(screenPos.x), y: Math.round(screenPos.y) } : null
      );
    },
    []
  );

  const emitBoardEvent = useCallback((evt: Omit<BoardVisualEvent, 'seq'>) => {
    const seq = boardEventSeqRef.current++;
    setBoardEvents((prev) => [...prev.slice(-31), { ...evt, seq }]);
  }, []);

  // Ensure sprites prewarm immediately whenever units exist in DEPLOY/PLAYING (including Tutorial & spawned tokens)
  useEffect(() => {
    if (!spriteIndex || !gameState) return;
    if (gameState.phase !== 'DEPLOY' && gameState.phase !== 'PLAYING') return;
    const units = Object.values(gameState.units);
    if (units.length === 0) return;
    const uniqueDefs = Array.from(new Set(units.map((u) => u.defId))).sort();
    const key = `${gameState.matchId}:${uniqueDefs.join(',')}`;
    if (prewarmedKeyRef.current === key) return;
    prewarmedKeyRef.current = key;
    prewarmMatchSprites(units, spriteIndex);
    prewarmModelVariantSprites(units, spriteIndex);
    const theme = mapThemes?.maps[normalizeMapId(gameState.mapId)];
    if (theme) {
      if (theme.dayBackdrop) void loadDecodedBattleImage(theme.dayBackdrop, 0);
      if (theme.nightBackdrop) void loadDecodedBattleImage(theme.nightBackdrop, 0);
    }
  }, [gameState, mapThemes, spriteIndex]);

  // --- Process Battle Events for Theater Overlays & Audio ---
  const processEvents = useCallback(
    (prevState: GameState, nextState: GameState, events: BattleEvent[], action: Action) => {
      if (!data) return;

      const theme = mapThemes?.maps[normalizeMapId(nextState.mapId)] ?? null;
      const isNight =
        prefs.dayNightMode === 'night'
          ? true
          : prefs.dayNightMode === 'day'
            ? false
            : nextState.rules.fogOfWarActive;

      const unitPos = (unitId?: string): GridPos | null => {
        if (!unitId) return null;
        const u = nextState.units[unitId] ?? prevState.units[unitId];
        return u ? { x: u.x, y: u.y } : null;
      };

      const isSkip = prefs.vignetteSpeed === 'skip';
      let clashQueuedTargetId: string | null = null;

      // 1. Handle combat vignette (FIX: core emits 'ATTACK' on HIT, 'DAMAGE' on true dmg, 'ATTACK_MISS' on MISS)
      if (action.type === 'ATTACK') {
        const atkUnit = prevState.units[action.attackerId];
        const defUnit = prevState.units[action.targetId];
        const dmgEvt = events.find(
          (e) => e.type === 'ATTACK' || e.type === 'DAMAGE' || e.type === 'ATTACK_MISS'
        );
        if (atkUnit && defUnit && dmgEvt) {
          const isHit = dmgEvt.type !== 'ATTACK_MISS';
          const isCrit = isHit && Boolean(dmgEvt.isCrit);
          const damage = isHit ? (dmgEvt.value ?? 0) : 0;
          const nextDef = nextState.units[action.targetId];
          const hpAfter = nextDef ? Math.max(0, nextDef.hp) : 0;
          const hpPostDamage = isHit ? Math.max(0, defUnit.hp - damage) : defUnit.hp;
          const postHealEvt = isHit
            ? events.find(
                (e) => e.type === 'HEAL' && e.targetId === action.targetId && (e.value ?? 0) > 0
              )
            : undefined;
          const postHitHeal =
            postHealEvt && (postHealEvt.value ?? 0) > 0
              ? {
                  amount: postHealEvt.value ?? 0,
                  hpPostDamage,
                  label: /asha savior/i.test(postHealEvt.message) ? 'ASHA SAVIOR' : 'POST-HIT HEAL',
                }
              : undefined;
          const defTiles = getUnitTiles(defUnit);
          let tileType = getEffectiveTileType(nextState, defUnit.x, defUnit.y) ?? 'plain';
          let bestCoverDef = Number.NEGATIVE_INFINITY;
          for (const dt of defTiles) {
            const effType = getEffectiveTileType(nextState, dt.x, dt.y);
            if (!effType) continue;
            const stats = getEffectiveTerrainStats(nextState, dt.x, dt.y);
            const coverDef = stats.isHighGround ? 0 : stats.defBonus;
            if (coverDef > bestCoverDef) {
              bestCoverDef = coverDef;
              tileType = effType;
            }
          }
          const tileDef = data.tileDefsByType[tileType];
          const fc = forecastCombat(prevState, atkUnit.instanceId, defUnit.instanceId);

          const armorPiercing =
            atkUnit.traits.some((t) => /^(ap|armor[- ]?pierc)/i.test(t)) ||
            fc.modifiers.some((m) => /armor-piercing/i.test(m));
          const shieldMitigated =
            isHit && fc.modifiers.some((m) => /shield|azure firewall|ceramic shieldwall/i.test(m));
          const weaponClass: BattleWeaponClass = fc.isSiege
            ? 'siege'
            : armorPiercing
              ? 'armor_piercing'
              : fc.isRanged
                ? 'ranged'
                : 'melee';
          const isMissile =
            fc.isSiege ||
            fc.isRanged ||
            atkUnit.unitClass === 'Long Distance' ||
            atkUnit.unitClass === 'Siege';

          emitBoardEvent({
            kind: 'attack',
            from: { x: atkUnit.x, y: atkUnit.y },
            to: { x: defUnit.x, y: defUnit.y },
            isCrit,
            isMissile,
          });

          emitBoardEvent({
            kind: 'popup',
            to: { x: defUnit.x, y: defUnit.y },
            text: isHit ? (isCrit ? `CRIT -${damage}!` : `-${damage}`) : 'MISS',
            color: isHit ? (isCrit ? '#fde047' : '#ff4d6a') : '#9eb0c9',
          });

          if (!isSkip) {
            clashQueuedTargetId = action.targetId;
            const effAtkStats = computeEffectiveStats(prevState, atkUnit, { isAttacking: true, target: defUnit });
            const effDefStats = computeEffectiveStats(prevState, defUnit);
            const atkModelInfo = getSquadModelInfo(atkUnit);
            const defModelBefore = getSquadModelInfo(defUnit);
            const defModelAfter = getSquadModelInfo({
              hp: postHitHeal ? hpPostDamage : hpAfter,
              maxHp: defUnit.maxHp,
              baseModels: defUnit.baseModels,
            });
            const defModelDropped =
              defModelAfter.models > 0 && defModelAfter.models < defModelBefore.models;

            enqueueClash({
              attacker: {
                id: atkUnit.instanceId,
                defId: atkUnit.defId,
                name: atkUnit.name,
                owner: atkUnit.owner,
                faction: atkUnit.faction,
                unitClass: atkUnit.unitClass,
                idleSprite:
                  resolveModelSpritePath(spriteIndex, atkUnit.defId, 'idle', {
                    isHyperscale: atkUnit.isHyperscale,
                    liveModels: atkModelInfo.models,
                    baseModels: atkUnit.baseModels,
                  }) ?? '',
                attackSprite:
                  resolveModelSpritePath(spriteIndex, atkUnit.defId, 'attack', {
                    isHyperscale: atkUnit.isHyperscale,
                    liveModels: atkModelInfo.models,
                    baseModels: atkUnit.baseModels,
                  }) ?? null,
                isHyperscale: atkUnit.isHyperscale,
                hpBefore: atkUnit.hp,
                hpAfter: atkUnit.hp,
                maxHp: atkUnit.maxHp,
                baseModels: atkUnit.baseModels,
                atk: Math.round(effAtkStats.atk),
                baseAtk: atkUnit.atk,
                effectiveAtk: Math.round(effAtkStats.atk),
                atkMultiplier: atkModelInfo.atkMultiplier,
                def: Math.round(effAtkStats.def),
                isLarge: atkUnit.isLarge,
                isElite: atkUnit.isElite,
                traits: atkUnit.traits,
              },
              defender: {
                id: defUnit.instanceId,
                defId: defUnit.defId,
                name: defUnit.name,
                owner: defUnit.owner,
                faction: defUnit.faction,
                unitClass: defUnit.unitClass,
                idleSprite:
                  resolveModelSpritePath(spriteIndex, defUnit.defId, 'idle', {
                    isHyperscale: defUnit.isHyperscale,
                    liveModels: defModelBefore.models,
                    baseModels: defUnit.baseModels,
                  }) ?? '',
                reactionSprite:
                  resolveModelSpritePath(spriteIndex, defUnit.defId, 'reaction', {
                    isHyperscale: defUnit.isHyperscale,
                    liveModels: defModelBefore.models,
                    baseModels: defUnit.baseModels,
                  }) ?? null,
                afterIdleSprite: defModelDropped
                  ? (resolveModelSpritePath(spriteIndex, defUnit.defId, 'idle', {
                      isHyperscale: defUnit.isHyperscale,
                      liveModels: defModelAfter.models,
                      baseModels: defUnit.baseModels,
                    }) ?? null)
                  : null,
                afterReactionSprite: defModelDropped
                  ? (resolveModelSpritePath(spriteIndex, defUnit.defId, 'reaction', {
                      isHyperscale: defUnit.isHyperscale,
                      liveModels: defModelAfter.models,
                      baseModels: defUnit.baseModels,
                    }) ?? null)
                  : null,
                isHyperscale: defUnit.isHyperscale,
                hpBefore: defUnit.hp,
                hpAfter,
                maxHp: defUnit.maxHp,
                baseModels: defUnit.baseModels,
                atk: Math.round(effDefStats.atk),
                baseAtk: defUnit.atk,
                effectiveAtk: Math.round(effDefStats.atk),
                atkMultiplier: defModelBefore.atkMultiplier,
                def: Math.round(effDefStats.def),
                isLarge: defUnit.isLarge,
                isElite: defUnit.isElite,
                traits: defUnit.traits,
              },
              damage,
              hitPct: fc.hitPct,
              critPct: fc.critPct,
              isHit,
              isCrit,
              isTrueDamage: Boolean(dmgEvt.isTrueDamage),
              isLethal: isHit && hpAfter <= 0,
              weaponClass,
              attackLabel:
                weaponClass === 'siege'
                  ? 'SIEGE'
                  : weaponClass === 'armor_piercing'
                    ? 'AP'
                    : weaponClass === 'ranged'
                      ? 'RANGED'
                      : 'MELEE',
              distance: fc.distance,
              terrainType: tileType,
              terrainName: tileDef?.in_world_name ?? tileType,
              terrainDefBonus: fc.terrainDefBonus,
              mapId: nextState.mapId,
              mapBackdrop: theme ? (isNight ? theme.nightBackdrop : theme.dayBackdrop) : undefined,
              isNight,
              shieldMitigated,
              armorPiercing,
              closingBellActive: nextState.closingBellActive,
              modifiers: fc.modifiers,
              postHitHeal,
            });
          } else {
            if (weaponClass === 'siege') audioEngine.playSfx('sfx_atk_siege');
            else if (weaponClass === 'ranged') audioEngine.playSfx('sfx_atk_ranged');
            else audioEngine.playSfx('sfx_atk_melee');

            if (!isHit) audioEngine.playSfx('sfx_hit_miss');
            else if (isCrit) audioEngine.playSfx('sfx_hit_crit');
            else if (shieldMitigated) audioEngine.playSfx('sfx_shield_block');
            if (isHit && hpAfter <= 0) audioEngine.playSfx('sfx_unit_defeat');
          }
        }
      }

      // 2. Move animation + SFX
      if (action.type === 'MOVE') {
        const unit = nextState.units[action.unitId];
        const prevUnit = prevState.units[action.unitId];
        if (unit && prevUnit) {
          emitBoardEvent({
            kind: 'move',
            unitId: unit.instanceId,
            path: action.path ?? [
              { x: prevUnit.x, y: prevUnit.y },
              { x: action.toX, y: action.toY },
            ],
          });
          audioEngine.playSfx(unit.footprint === '2x2' ? 'sfx_move_step_heavy' : 'sfx_move_step_light');
        }
      }

      if (action.type === 'UNDO_MOVE') {
        audioEngine.playSfx('sfx_undo_move');
      }

      // 3. Scan semantic battle events
      for (const evt of events) {
        if (evt.type === 'FLANK_CROSS') {
          audioEngine.playSfx('sfx_flank_cross_toll');
        } else if (evt.type === 'EXCHANGE_CAPTURE') {
          audioEngine.playSfx('sfx_exchange_capture');
          if ((evt.value ?? 0) > 0) {
            const fallbackActor = evt.actorId ? nextState.units[evt.actorId] : null;
            const popupPos =
              evt.pos ?? (fallbackActor ? { x: fallbackActor.x, y: fallbackActor.y } : null);
            if (popupPos) {
              emitBoardEvent({
                kind: 'popup',
                to: popupPos,
                text: `+${evt.value} Hype`,
                color: '#f59e0b',
              });
            }
          }
        } else if (evt.type === 'FOW_REVEAL') {
          audioEngine.playSfx('sfx_fow_reveal');
        } else if (evt.type === 'MONOPOLY_TICK') {
          if (isSkip) audioEngine.playSfx('sfx_monopoly_tick');
          enqueueBanner({
            kind: 'MONOPOLY_COUNTDOWN',
            title: `MARKET MONOPOLY · TURN ${evt.value ?? 1} / 3`,
            subtitle: evt.message,
            owner: evt.player,
            exchangeCount: nextState.exchangePoints.length,
            monopolyStep: Math.max(1, Math.min(3, Math.round(evt.value ?? 1))) as 1 | 2 | 3,
          });
        } else if (evt.type === 'MONOPOLY_RESET') {
          enqueueBanner({
            kind: 'MONOPOLY_BROKEN',
            title: 'MONOPOLY BROKEN',
            subtitle: evt.message,
            exchangeCount: nextState.exchangePoints.length,
          });
        } else if (evt.type === 'HYPERSCALE_TRANSFORM') {
          const g = nextState.units[evt.actorId ?? ''];
          if (g && g.owner === viewerPlayer) {
            hyperscalesThisMatchRef.current += 1;
          }
          if (g && !isSkip) {
            const meta = FACTION_META[g.faction];
            enqueueCutIn({
              mode: 'hyperscale',
              faction: g.faction,
              ticker: meta.ticker,
              owner: g.owner,
              actorName: g.name,
              actorDefId: g.defId,
              title: `HYPERSCALE FORM — ${meta.hyperForm.toUpperCase()}`,
              subtitle: '0 CP FREE ACTION · ACTIVATION-TURN GRACE',
              formName: meta.hyperForm,
              statBadges: ['+2 ATK', '+2 DEF', '+1 MOV', '-1H SKILLS'],
              humanSprite: rawSpritePath(spriteIndex, g.defId, 'idle') ?? null,
              hyperSprite: rawSpritePath(spriteIndex, g.defId, 'hyperscaleIdle') ?? null,
            });
          } else {
            audioEngine.playSfx('sfx_hyperscale_transform');
          }
        } else if (evt.type === 'HYPERSCALE_REVERT') {
          audioEngine.playSfx('sfx_hyperscale_revert');
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'SKILL_CAST' && evt.skillId) {
          const isUlt = evt.skillId.endsWith('-SKL-3');
          const isExec = evt.skillId.endsWith('-EXC-1-ACT') || evt.skillId.endsWith('-EXC-2-ACT');
          const isSig = evt.skillId.endsWith('-SIG-ACT');
          const actor = evt.actorId ? (nextState.units[evt.actorId] ?? prevState.units[evt.actorId]) : null;
          const info = getSkillDefLookupInfo(evt.skillId);

          if (isUlt && actor && !isSkip) {
            const meta = FACTION_META[actor.faction];
            enqueueCutIn({
              mode: 'ultimate',
              faction: actor.faction,
              ticker: meta.ticker,
              owner: actor.owner,
              actorName: actor.name,
              actorDefId: actor.defId,
              title: meta.ultimate.toUpperCase(),
              subtitle: evt.message,
              skillId: evt.skillId,
              hypeCost: info?.cost,
              cutinSprite: rawSpritePath(spriteIndex, actor.defId, 'hyperscaleCutin') ?? null,
              hyperSprite: rawSpritePath(spriteIndex, actor.defId, 'hyperscaleIdle') ?? null,
            });
          } else if ((isExec || isSig) && actor && !isSkip) {
            const meta = FACTION_META[actor.faction];
            enqueueCutIn({
              mode: isSig ? 'signature' : 'executive',
              faction: actor.faction,
              ticker: meta.ticker,
              owner: actor.owner,
              actorName: actor.name,
              actorDefId: actor.defId,
              title: (info?.name ?? evt.skillId).toUpperCase(),
              subtitle: evt.message,
              effectBadge: evt.message,
              skillId: evt.skillId,
              hypeCost: info?.cost,
              attackSprite: rawSpritePath(spriteIndex, actor.defId, 'attack') ?? null,
            });
          } else if (isUlt) {
            audioEngine.playSfx('sfx_cutin_ultimate');
            if (actor) pushToast(`${actor.name}: ${evt.message}`, 'bull');
          } else if (evt.skillId === 'NIV-SKL-1' || evt.skillId === 'MET-SKL-2') {
            audioEngine.playSfx('sfx_skill_debuff_freeze');
            if (evt.skillId === 'NIV-SKL-1') {
              const p = evt.pos ?? unitPos(evt.targetId);
              if (p) emitBoardEvent({ kind: 'popup', to: p, text: 'FROZEN', color: '#7dd3fc' });
            }
            pushToast(evt.message, 'warn');
          } else if (evt.skillId === 'MET-EXC-2-ACT' || evt.skillId === 'ALP-EXC-2-ACT' || evt.skillId === 'ALP-EXC-1-ACT') {
            audioEngine.playSfx('sfx_skill_debuff_freeze');
            if (actor) pushToast(`${actor.name}: ${evt.message}`, 'warn');
          } else {
            audioEngine.playSfx('sfx_skill_buff_heal');
            if (actor && !evt.skillId.endsWith('-SKL-2')) {
              pushToast(`${actor.name}: ${evt.message}`, 'bull');
            }
          }
        } else if (evt.type === 'DAMAGE') {
          if (action.type === 'ATTACK' && evt.targetId === action.targetId) continue;
          const p = evt.pos ?? unitPos(evt.targetId);
          const dmgVal = evt.value ?? 0;
          if (p) {
            const isFall = /fall damage/i.test(evt.message);
            emitBoardEvent({
              kind: 'popup',
              to: p,
              text: isFall ? `-${dmgVal} FALL · STUN` : evt.isTrueDamage ? `-${dmgVal} TRUE` : `-${dmgVal}`,
              color: isFall ? '#f59e0b' : evt.isTrueDamage ? '#fde047' : '#ff4d6a',
            });
          }
          audioEngine.playSfx('sfx_atk_siege', { volume: 0.78 });
          if (/ai bust/i.test(evt.message)) {
            enqueueBanner({
              kind: 'AI_BUST',
              title: 'AI BUST',
              subtitle: evt.message,
              owner: evt.player,
            });
          } else if (/circular financing/i.test(evt.message)) {
            pushToast(evt.message, 'warn');
          }
        } else if (evt.type === 'HAZARD_TRIGGER') {
          const p = evt.pos ?? unitPos(evt.targetId);
          const val = evt.value ?? 0;
          const isSlow = val < 0 || /slow/i.test(evt.message);
          if (p) {
            emitBoardEvent({
              kind: 'popup',
              to: p,
              text: isSlow ? 'SLOW -1M' : val > 0 ? `-${val}` : 'HAZARD',
              color: isSlow ? '#eab308' : '#fb923c',
            });
          }
          audioEngine.playSfx('sfx_ui_invalid', { volume: 0.65 });
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'STRUCTURE_DAMAGED') {
          if (evt.pos) {
            emitBoardEvent({
              kind: 'popup',
              to: evt.pos,
              text: `CRACKED (${evt.value ?? 1}/${evt.secondaryValue ?? 2} HP)`,
              color: '#f59e0b',
            });
          }
          audioEngine.playSfx('sfx_atk_siege', { volume: 0.85 });
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'STRUCTURE_COLLAPSED') {
          if (evt.pos) {
            emitBoardEvent({
              kind: 'popup',
              to: evt.pos,
              text: 'COLLAPSED!',
              color: '#fb7185',
            });
          }
          audioEngine.playSfx('sfx_hit_crit', { volume: 0.9 });
          audioEngine.playSfx('sfx_atk_siege', { volume: 0.85 });
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'HEAL') {
          const p = evt.pos ?? unitPos(evt.targetId);
          const isSavior = /asha savior/i.test(evt.message);
          if (p && (evt.value ?? 0) > 0) {
            emitBoardEvent({
              kind: 'popup',
              to: p,
              text: isSavior ? `+${evt.value} SAVIOR!` : `+${evt.value}`,
              color: '#00e5a0',
            });
          }
          if (isSavior) {
            pushToast(evt.message, 'bull');
          }
          audioEngine.playSfx('sfx_skill_buff_heal');
        } else if (evt.type === 'PASSIVE_TRIGGER') {
          const sid = evt.skillId ?? '';
          if (sid === 'MET-PASSIVE-ALGORITHM') {
            const p = evt.pos ?? unitPos(evt.actorId);
            if (p) {
              emitBoardEvent({
                kind: 'popup',
                to: p,
                text: (evt.value ?? 0) > 0 ? '+1H ALGORITHM' : 'ALGORITHM +1/-1',
                color: '#00d4ff',
              });
            }
            enqueueBanner({
              kind: 'PASSIVE_TRIGGER',
              title: 'THE ALGORITHM',
              subtitle: evt.message,
              faction: 'Metty',
              owner: evt.player,
              chips: ['+1H', '+1/-1 FLANK', '+1 CP NEXT'],
            });
            if (isSkip) {
              audioEngine.playSfx('sfx_hype_gain');
              pushToast(evt.message, 'bull');
            }
          } else if (sid === 'ALP-PASSIVE-AD-REVENUE') {
            const p = evt.pos ?? unitPos(evt.actorId);
            if (p) {
              emitBoardEvent({
                kind: 'popup',
                to: p,
                text: `+${evt.value ?? 4}H AD REV`,
                color: '#f59e0b',
              });
            }
            enqueueBanner({
              kind: 'PASSIVE_TRIGGER',
              title: 'AD REVENUE',
              subtitle: evt.message,
              faction: 'Alpha',
              owner: evt.player,
              chips: ['+4 HYPE'],
            });
            if (isSkip) {
              audioEngine.playSfx('sfx_hype_gain');
              pushToast(evt.message, 'bull');
            }
          } else if (
            sid === 'APP-PASSIVE-PREMIUM-MARGINS' ||
            sid === 'APP-PASSIVE-PREMIUM-MARGINS-P2'
          ) {
            const p = unitPos(evt.actorId);
            if (p) {
              emitBoardEvent({
                kind: 'popup',
                to: p,
                text: 'PREMIUM MARGINS',
                color: '#e2e8f0',
              });
            }
            enqueueBanner({
              kind: 'PASSIVE_TRIGGER',
              title: 'PREMIUM MARGINS',
              subtitle: evt.message,
              faction: 'Appla',
              owner: evt.player,
            });
            if (isSkip) {
              audioEngine.playSfx('sfx_hype_gain');
              pushToast(evt.message, 'bull');
            }
          } else if (sid === 'MIC-PASSIVE-PROPILOT-SIPHON') {
            const p = unitPos(evt.actorId);
            if (p) {
              emitBoardEvent({
                kind: 'popup',
                to: p,
                text: `+${evt.value ?? 1}H SIPHON`,
                color: '#38bdf8',
              });
            }
            pushToast(evt.message, 'bull');
          } else if (sid === 'NIV-PASSIVE-AI-BOOM') {
            enqueueBanner({
              kind: 'AI_BOOM',
              title: 'AI BOOM',
              subtitle: evt.message,
              hypeDelta: evt.value,
              owner: evt.player,
            });
          } else if (sid === 'MIC-PASSIVE-SAVIOR') {
            // Already surfaced via the HEAL popup/toast and BattleClashModal Savior badge
          } else {
            pushToast(evt.message, 'bull');
          }
        } else if (evt.type === 'EARNINGS_CALL') {
          audioEngine.playSfx('sfx_earnings_ping');
          const isBeat = (evt.value ?? 1) >= 0;
          enqueueBanner({
            kind: isBeat ? 'GUIDANCE_BEAT' : 'GUIDANCE_MISS',
            title: isBeat ? `GUIDANCE BEAT · R${nextState.round}` : `GUIDANCE MISS · R${nextState.round}`,
            subtitle: evt.message,
            owner: evt.player,
            round: nextState.round,
          });
        } else if (evt.type === 'HYPE_CHANGE') {
          if (/\(AI Boom\)/i.test(evt.message)) {
            enqueueBanner({
              kind: 'AI_BOOM',
              title: 'AI BOOM',
              subtitle: evt.message,
              hypeDelta: evt.value,
              owner: evt.player,
            });
          } else if (/\(AI Bust\)/i.test(evt.message)) {
            enqueueBanner({
              kind: 'AI_BUST',
              title: 'AI BUST',
              subtitle: evt.message,
              owner: evt.player,
            });
          } else if (/\(Supply Chain\)/i.test(evt.message)) {
            const g = evt.player ? findPlayerGoddess(nextState, evt.player) : null;
            if (g) emitBoardEvent({ kind: 'popup', to: { x: g.x, y: g.y }, text: '+1H SUPPLY CHAIN', color: '#fbbf24' });
            pushToast(evt.message, 'bull');
          } else if (/\(Altered Algorithm\)/i.test(evt.message)) {
            const g = evt.player ? findPlayerGoddess(nextState, evt.player) : null;
            if (g) emitBoardEvent({ kind: 'popup', to: { x: g.x, y: g.y }, text: `+${evt.value ?? 1}H DAEMON`, color: '#00d4ff' });
            pushToast(evt.message, 'bull');
          } else if (/\(Web Crawling Monetized Flank Entry\)/i.test(evt.message)) {
            const g = evt.player ? findPlayerGoddess(nextState, evt.player) : null;
            if (g) emitBoardEvent({ kind: 'popup', to: { x: g.x, y: g.y }, text: '+1H WEB CRAWL', color: '#f59e0b' });
            pushToast(evt.message, 'bull');
          } else if (/\((DGX SuperPOD|Shadow Profile Op)\)/i.test(evt.message)) {
            pushToast(evt.message, 'bull');
          }
        } else if (evt.type === 'MONETIZED_FLANK_ROTATE' && hasAlphaInMatch(nextState)) {
          const flankLabel = FLANK_NAMES[evt.flank ?? nextState.monetizedFlank] ?? 'ROTATED';
          enqueueBanner({
            kind: 'MONETIZED_FLANK',
            flankLabel,
            title: `MONETIZED FLANK → ${flankLabel}`,
            subtitle: evt.message,
          });
          if (isSkip) {
            audioEngine.playSfx('sfx_hype_gain');
            pushToast(evt.message, 'bull');
          }
        } else if (evt.type === 'UNIT_STOLEN' || evt.type === 'UNIT_HIJACKED') {
          audioEngine.playSfx('sfx_skill_steal_hijack');
          const p = evt.pos ?? unitPos(evt.targetId);
          if (p) {
            emitBoardEvent({
              kind: 'popup',
              to: p,
              text: evt.type === 'UNIT_STOLEN' ? 'ACQUIRED!' : 'HIJACKED!',
              color: '#38bdf8',
            });
          }
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'UNIT_SHADOWBANNED') {
          audioEngine.playSfx('sfx_skill_debuff_freeze');
          const p = evt.pos ?? unitPos(evt.targetId);
          if (p) {
            emitBoardEvent({ kind: 'popup', to: p, text: 'SHADOWBAN', color: '#a855f7' });
          }
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'UNIT_SHADOWBAN_RETURN') {
          const p = evt.pos ?? unitPos(evt.targetId);
          if (p) {
            emitBoardEvent({ kind: 'popup', to: p, text: 'BACK', color: '#a855f7' });
          }
          pushToast(evt.message, 'info');
        } else if (evt.type === 'UNITS_SWAPPED') {
          audioEngine.playSfx('sfx_skill_debuff_freeze');
          const pA = unitPos(evt.targetId);
          const secId =
            typeof evt.payload?.secondaryUnitId === 'string'
              ? evt.payload.secondaryUnitId
              : undefined;
          const pB = unitPos(secId);
          if (pA) emitBoardEvent({ kind: 'popup', to: pA, text: 'SWAP!', color: '#76b900' });
          if (pB) emitBoardEvent({ kind: 'popup', to: pB, text: 'SWAP!', color: '#76b900' });
          pushToast(evt.message, 'bull');
        } else if (evt.type === 'UNIT_HIJACK_RETURN') {
          pushToast(evt.message, 'info');
        } else if (evt.type === 'TOKEN_SPAWNED') {
          audioEngine.playSfx('sfx_unit_place');
          if (evt.pos) {
            emitBoardEvent({ kind: 'popup', to: evt.pos, text: 'SPAWN', color: '#00d4ff' });
          }
        } else if (evt.type === 'CP_CHANGE') {
          audioEngine.playSfx('sfx_hype_gain');
          pushToast(evt.message, 'bull');
        } else if (evt.type === 'UNIT_DEFEAT') {
          if (clashQueuedTargetId && evt.targetId === clashQueuedTargetId) continue;
          audioEngine.playSfx('sfx_unit_defeat');
          const p = evt.pos ?? unitPos(evt.targetId);
          if (p) emitBoardEvent({ kind: 'popup', to: p, text: 'KO!', color: '#ff4d6a' });
        } else if (evt.type === 'CLOSING_BELL_START') {
          if (isSkip) audioEngine.playSfx('sfx_closing_bell_ring');
          void audioEngine.playMapMusic(nextState.mapId, nextState.rules.fogOfWarActive, true);
          enqueueBanner({
            kind: 'CLOSING_BELL',
            title: 'CLOSING BELL · 4 ROUNDS LEFT',
            subtitle: '+1 ATK · +4% CRIT · ALL HEALING DISABLED',
            roundsLeft: Math.max(1, nextState.roundCap - nextState.round + 1),
          });
        } else if (evt.type === 'SUNSET') {
          audioEngine.playSfx('sfx_sunset_sacrifice');
          const p = evt.pos ?? unitPos(evt.targetId);
          if (p) emitBoardEvent({ kind: 'popup', to: p, text: '+1H SUNSET', color: '#fbbf24' });
        } else if (evt.type === 'PROPILOT_PROMPT') {
          if (isSkip) audioEngine.playSfx('sfx_skill_debuff_freeze');
          enqueueBanner({
            kind: 'PROPILOT_ALERT',
            title: evt.skillId === 'MIC-SIG-ACT' ? 'PROPILOT 365 DISRUPTION' : 'PROPILOT DISRUPTION',
            subtitle: evt.message,
            owner: evt.player,
          });
        } else if (evt.type === 'TURN_START' && nextState.phase === 'PLAYING') {
          if (evt.turn > 1 && !nextState.winner) {
            if (isSkip) {
              audioEngine.playSfx(
                evt.player === viewerPlayer ? 'sfx_turn_start' : 'sfx_enemy_turn_start'
              );
            }
            enqueueBanner({
              kind: 'TURN_START',
              title: `${evt.player === 'p1' ? '▲ P1' : '▼ P2'} TURN · ROUND ${String(nextState.round).padStart(2, '0')}`,
              subtitle: 'Active Command',
              owner: evt.player,
              round: nextState.round,
              turnNumber: nextState.turnNumber,
            });
          } else {
            audioEngine.playSfx(
              evt.player === viewerPlayer ? 'sfx_turn_start' : 'sfx_enemy_turn_start'
            );
          }
        } else if (evt.type === 'MATCH_END' && nextState.winner) {
          const winnerId = nextState.winner.winner;
          const viewerWon = winnerId === viewerPlayer;
          const winGoddess = findPlayerGoddess(nextState, winnerId);
          const p1Ex = nextState.exchangePoints.filter((ep) => ep.owner === 'p1').length;
          const p2Ex = nextState.exchangePoints.filter((ep) => ep.owner === 'p2').length;
          void audioEngine.playMusic(viewerWon || matchMode === 'hotseat' ? 'mus_victory_fanfare' : 'mus_defeat_sting', {
            loop: false,
            fadeMs: 300,
          });

          let bannerRankSummary: EventBannerRankSummary | undefined;
          let rankedMatchCounted = true;
          const isPaperMode = matchMode === 'ranked_skirmish';
          const isTradingMode = matchMode === 'ranked_online';
          const matchedOnlineOpp = rankedOnlineMatchRef.current;

          if ((isPaperMode || isTradingMode) && recordedRankMatchIdRef.current !== nextState.matchId) {
            recordedRankMatchIdRef.current = nextState.matchId;
            const cfg = rankingConfigRef.current;
            const currentRank = ensureCurrentQuarterSeason(rankStateRef.current, new Date(), cfg).state;
            const matchOutcome: 'win' | 'loss' = viewerWon ? 'win' : 'loss';
            const recorded = isPaperMode
              ? recordPaperMatch(
                  currentRank,
                  {
                    aiDifficulty:
                      activeRankedMatchMetaRef.current?.opponentId ??
                      aiDifficultyToRankOpponent(setupConfig.difficulty),
                    result: matchOutcome,
                    mapId: nextState.mapId,
                    activeEvent: activeSeasonalEventRef.current,
                  },
                  cfg
                )
              : recordTradingMatch(
                  currentRank,
                  {
                    opponentId: matchedOnlineOpp?.opponentUid ?? onlineRoomCode ?? 'p2p_peer',
                    opponentShares:
                      matchedOnlineOpp?.opponentShares ?? cfg.tracks.trading.startingShares,
                    result: matchOutcome,
                    turnCount: nextState.round,
                    mapTier: nextState.rules.tier,
                    mapId: nextState.mapId,
                    activeEvent: activeSeasonalEventRef.current,
                  },
                  cfg
                );

            rankedMatchCounted = recorded.summary.counted;
            rankStateRef.current = recorded.state;
            setRankState(recorded.state);
            saveRankState(recorded.state);
            setLastMatchRankSummary(recorded.summary);

            if (isPaperMode && authUserRef.current && rankedSkirmishSessionIdRef.current) {
              const sid = rankedSkirmishSessionIdRef.current;
              rankedSkirmishSessionIdRef.current = null;
              void loadFirebase()
                .then((fb) =>
                  fb.rankedClient.completeRankedSkirmish({
                    sessionId: sid,
                    outcome: matchOutcome,
                    turnsPlayed: nextState.round,
                  })
                )
                .catch(() => {
                  // Graceful fallback on Starter Tier where Cloud Functions v2 are not deployed
                });
            }

            if (isTradingMode && rankedQueueHandleRef.current) {
              rankedQueueHandleRef.current = null;
            }

            const badge = recorded.summary.badge;
            bannerRankSummary = {
              trackId: badge.trackId,
              trackLabel: badge.trackLabel,
              tag: badge.tag,
              counted: recorded.summary.counted,
              reason: recorded.summary.reason,
              tierName: badge.tierName,
              tierColor: badge.tierColor,
              inPlacement: badge.inPlacement,
              placementsCompleted: badge.placementsCompleted,
              placementsRequired: badge.placementsRequired,
              newShares: recorded.summary.newShares,
              sharesFormatted: badge.sharesFormatted,
              sharesDelta: recorded.summary.sharesDelta,
              sharesDeltaFormatted: recorded.summary.sharesDeltaFormatted,
              eventBonusApplied: recorded.summary.eventBonusApplied,
              eventMultiplier: recorded.summary.eventMultiplier,
              appliedEventName: recorded.summary.appliedEventName,
              promoted: recorded.summary.promoted,
              demoted: recorded.summary.demoted,
              dampened: recorded.summary.dampened,
              progressPct: badge.progress.progressPct,
              nextTierName: badge.progress.nextTier?.name ?? null,
              sharesToNext: badge.progress.sharesToNext,
            };
          }

          if (recordedCareerMatchIdRef.current !== nextState.matchId) {
            recordedCareerMatchIdRef.current = nextState.matchId;
            const viewerGoddess = findPlayerGoddess(nextState, viewerPlayer);
            const oppPlayer: PlayerId = viewerPlayer === 'p1' ? 'p2' : 'p1';
            const oppGoddess = findPlayerGoddess(nextState, oppPlayer);
            const viewerFaction = viewerGoddess?.faction ?? 'Appla';
            const oppFaction = oppGoddess?.faction ?? 'Micro';
            const viewerExchanges = nextState.exchangePoints.filter(
              (ep) => ep.owner === viewerPlayer
            ).length;
            const nextCareer = recordCareerMatch(careerStatsRef.current, {
              matchId: nextState.matchId,
              mode: matchMode,
              faction: viewerFaction,
              opponentFaction: oppFaction,
              result: viewerWon ? 'win' : 'loss',
              rounds: nextState.round,
              damageDealt: nextState.players[viewerPlayer]?.totalDamageDealt ?? 0,
              exchangesCaptured: viewerExchanges,
              hyperscales: hyperscalesThisMatchRef.current,
            });
            careerStatsRef.current = nextCareer;
            setCareerStats(nextCareer);
            saveCareerStats(nextCareer);

            const signedInUser = authUserRef.current;
            if (signedInUser) {
              const latestRank = rankStateRef.current;
              const latestHandle = traderHandleRef.current;
              const latestHasCustom = hasCustomHandleRef.current;
              const winnerReason = nextState.winner.reason;

              void (async () => {
                try {
                  await syncCloudProgress({
                    user: signedInUser,
                    rank: latestRank,
                    career: nextCareer,
                    handle: latestHandle,
                    hasCustomHandle: latestHasCustom,
                  });
                } catch {
                  // Non-fatal: localStorage already holds updated rank and career stats
                }

                // Skip outcome/claim when match did not count (Turn-3 guardrail, SN-02)
                if (isTradingMode && matchedOnlineOpp && rankedMatchCounted) {
                  try {
                    const fb = await loadFirebase();
                    const entryInput = buildLeaderboardEntryInput({
                      uid: signedInUser.uid,
                      handle: latestHandle,
                      rank: latestRank,
                      career: nextCareer,
                    });
                    const outcome = await fb.reportRankedMatchOutcome(matchedOnlineOpp.ticketId, {
                      myUid: signedInUser.uid,
                      winnerUid: viewerWon ? signedInUser.uid : matchedOnlineOpp.opponentUid,
                      isForfeit: winnerReason === 'FORFEIT' && !viewerWon,
                    });
                    if (outcome?.status === 'completed') {
                      const claimed = await fb.claimTradingLeaderboardUpdate({
                        uid: signedInUser.uid,
                        ticketId: matchedOnlineOpp.ticketId,
                        role: matchedOnlineOpp.role,
                        entryInput,
                      });
                      if (claimed) {
                        removePendingTradingClaim(matchedOnlineOpp.ticketId);
                      }
                    } else if (outcome?.status === 'pending_outcome') {
                      // First reporter: persist pending claim and watch ticket until opponent confirms (SN-02)
                      addPendingTradingClaim({
                        ticketId: matchedOnlineOpp.ticketId,
                        role: matchedOnlineOpp.role,
                        uid: signedInUser.uid,
                      });
                      if (pendingTicketUnsubRef.current) {
                        pendingTicketUnsubRef.current();
                        pendingTicketUnsubRef.current = null;
                      }
                      const unsub = fb.subscribeToRankedTicket(
                        matchedOnlineOpp.ticketId,
                        (updatedTicket) => {
                          if (updatedTicket.status === 'completed') {
                            unsub();
                            if (pendingTicketUnsubRef.current === unsub) {
                              pendingTicketUnsubRef.current = null;
                            }
                            void fb
                              .claimTradingLeaderboardUpdate({
                                uid: signedInUser.uid,
                                ticketId: matchedOnlineOpp.ticketId,
                                role: matchedOnlineOpp.role,
                                entryInput,
                              })
                              .then((ok) => {
                                if (ok) {
                                  removePendingTradingClaim(matchedOnlineOpp.ticketId);
                                  void refreshLeaderboards();
                                }
                              })
                              .catch(() => {});
                          } else if (updatedTicket.status === 'disputed') {
                            unsub();
                            if (pendingTicketUnsubRef.current === unsub) {
                              pendingTicketUnsubRef.current = null;
                            }
                            removePendingTradingClaim(matchedOnlineOpp.ticketId);
                            pushToast(
                              'Match outcome was disputed by opponent — no Trading Shares awarded.',
                              'warn'
                            );
                          }
                        }
                      );
                      pendingTicketUnsubRef.current = unsub;
                    } else if (outcome?.status === 'disputed') {
                      removePendingTradingClaim(matchedOnlineOpp.ticketId);
                      pushToast(
                        'Match outcome conflict detected — ticket marked disputed.',
                        'warn'
                      );
                    }
                  } catch {
                    // Non-fatal: outcome confirmation or atomic claim can be retried on next sign-in
                    addPendingTradingClaim({
                      ticketId: matchedOnlineOpp.ticketId,
                      role: matchedOnlineOpp.role,
                      uid: signedInUser.uid,
                    });
                  }
                }

                try {
                  await refreshLeaderboards();
                } catch {
                  // Ignore transient leaderboard refresh error
                }
              })();
            }
          }

          enqueueBanner({
            kind: viewerWon || matchMode === 'hotseat' ? 'VICTORY' : 'DEFEAT',
            title:
              matchMode === 'hotseat'
                ? `${winnerId === 'p1' ? '▲ PLAYER 1' : '▼ PLAYER 2'} VICTORY`
                : viewerWon
                  ? 'VICTORY — HOSTILE TAKEOVER'
                  : 'DEFEAT — DELISTED',
            subtitle: nextState.winner.detail,
            winReason: nextState.winner.reason,
            faction: winGoddess?.faction,
            owner: winnerId,
            stats: [
              { label: 'ROUNDS', value: `${nextState.round}` },
              { label: 'EXCHANGES', value: `${p1Ex}-${p2Ex}` },
              { label: 'P1 DMG', value: `${nextState.players.p1.totalDamageDealt}` },
              { label: 'P2 DMG', value: `${nextState.players.p2.totalDamageDealt}` },
            ],
            rankSummary: bannerRankSummary,
          });
        }
      }
    },
    [
      buildLeaderboardEntryInput,
      data,
      emitBoardEvent,
      enqueueBanner,
      enqueueClash,
      enqueueCutIn,
      mapThemes,
      matchMode,
      onlineRoomCode,
      prefs.dayNightMode,
      prefs.vignetteSpeed,
      pushToast,
      refreshLeaderboards,
      setupConfig.difficulty,
      spriteIndex,
      syncCloudProgress,
      viewerPlayer,
    ]
  );

  // --- Central Action Dispatcher ---
  const dispatchAction = useCallback(
    (action: Action, opts?: { fromRemote?: boolean }): { ok: boolean; error?: string } => {
      const prev = gameStateRef.current;
      if (!prev || !data) return { ok: false, error: 'No active match' };

      const res = applyAction(prev, action, data);
      if (!res.ok) {
        if (!opts?.fromRemote) {
          audioEngine.playSfx('sfx_ui_invalid');
          pushToast(res.message, 'error');
        }
        return { ok: false, error: res.message };
      }

      gameStateRef.current = res.state;
      setGameState(res.state);

      // Update parsedMap if VIX hazards or terrain changed
      const actorPlayer = action.player ?? prev.activePlayer;
      let packetHex: string | undefined;
      try {
        packetHex = packetToHex(
          encodeActionPacket(action, { player: actorPlayer, seed: res.state.matchSeed })
        );
      } catch {
        // Optional packet serialization fallback
      }

      const stateHashAfter = res.state.stateHash || computeStateHash(res.state);
      const entry: ReplayActionEntry = {
        seq: res.state.actionSeq,
        player: actorPlayer,
        action,
        packetHex,
        stateHashAfter,
        turn: res.state.turnNumber,
        round: res.state.round,
      };
      replayActionsRef.current.push(entry);

      // Transmit local actions over P2P transport without echo loops (SN-01)
      if (
        !opts?.fromRemote &&
        (matchMode === 'online' || matchMode === 'ranked_online') &&
        activeNetTransportRef.current
      ) {
        try {
          activeNetTransportRef.current.send({
            type: 'ACTION',
            action,
            packetHex,
            stateHashAfter,
          });
        } catch {
          // Best-effort P2P send
        }
      }

      // Build ReplayLog lazily on FINISHED instead of cloning on every action (SN-20)
      if (res.state.phase === 'FINISHED') {
        const replaySnapshot: ReplayLog = {
          schemaVersion: '1.0.0',
          matchId: res.state.matchId,
          matchSeed: res.state.matchSeed,
          rules: res.state.rules,
          lockedMarketState: res.state.lockedMarketState,
          createdAtIso: res.state.lockedMarketState.updated_at_iso,
          actions: [...replayActionsRef.current],
          finalStateHash: res.state.stateHash,
          winner: res.state.winner,
        };
        setCurrentReplayLog(replaySnapshot);
        saveReplayToHistory(replaySnapshot);
        if (matchMode === 'daily' && res.state.winner?.winner === 'p1') {
          const marketDate = res.state.lockedMarketState.market_date;
          void import('../ai')
            .then((aiMod) => {
              const st = aiMod.recordDailyChallengeWin(marketDate);
              pushToast(
                `Daily Challenge cleared! Streak: ${st.currentStreak} (Best: ${st.bestStreak})`,
                'bull'
              );
            })
            .catch(() => {});
        }
      }

      // Sync phase transitions
      if (prev.phase !== 'DEPLOY' && res.state.phase === 'DEPLOY') {
        setScreen('match');
        const firstUnplaced = Object.values(res.state.units).find(
          (u) => u.owner === (matchMode === 'hotseat' ? 'p1' : viewerPlayer)
        );
        setPendingDeployUnitId(firstUnplaced?.instanceId ?? null);
        prewarmMatchSprites(Object.values(res.state.units), spriteIndex);
        prewarmModelVariantSprites(Object.values(res.state.units), spriteIndex);
        void audioEngine.playMapMusic(res.state.mapId, res.state.rules.fogOfWarActive, false);
        pushToast('Deploy units onto your highlighted home rows!', 'bull');
      }

      if (prev.phase === 'DEPLOY' && res.state.phase === 'PLAYING') {
        setPendingDeployUnitId(null);
        setHoveredTile(null, null);
        prewarmMatchSprites(Object.values(res.state.units), spriteIndex);
        prewarmModelVariantSprites(Object.values(res.state.units), spriteIndex);
        const expectedTrack = resolveMapMusicTrackId(res.state.mapId, res.state.closingBellActive);
        if (audioEngine.getCurrentTrackId() !== expectedTrack) {
          void audioEngine.playMapMusic(
            res.state.mapId,
            res.state.rules.fogOfWarActive,
            res.state.closingBellActive
          );
        }
        if (prefs.vignetteSpeed === 'skip') {
          audioEngine.playSfx('sfx_opening_bell_ring');
        }
        enqueueBanner({
          kind: 'OPENING_BELL',
          title: 'OPENING BELL',
          subtitle: res.state.rules.fogOfWarActive
            ? 'AFTER-HOURS — FORECAST OF WAR ACTIVE'
            : 'MARKET OPEN — FULL VISIBILITY',
        });
      }

      // Reconcile selected unit & active skill preview so they never stay stuck on dead/hidden/moved units
      const effectiveViewer: PlayerId =
        matchMode === 'hotseat' && res.state.phase === 'PLAYING'
          ? res.state.activePlayer
          : viewerPlayer;

      if (selectedUnitIdRef.current) {
        const sel = res.state.units[selectedUnitIdRef.current];
        const stillValid =
          Boolean(sel) &&
          (res.state.phase === 'DEPLOY' ||
            (isUnitActiveOnBoard(sel) &&
              (sel.owner === effectiveViewer ||
                !res.state.rules.fogOfWarActive ||
                isUnitVisibleToPlayer(res.state, effectiveViewer, sel))));
        if (!stillValid) {
          setSelectedUnitId(null);
          setDemolishMode(false);
          setUnitSheetState(0);
        }
      }

      if (
        demolishModeRef.current &&
        (res.state.phase !== 'PLAYING' ||
          res.state.activePlayer !== prev.activePlayer ||
          action.type === 'END_TURN' ||
          action.type === 'UNDO_MOVE' ||
          action.type === 'MOVE' ||
          action.type === 'ATTACK' ||
          action.type === 'DEMOLISH_HIGH_GROUND' ||
          action.type === 'USE_SKILL')
      ) {
        setDemolishMode(false);
      }

      if (targetingSkillRef.current) {
        const curTarget = targetingSkillRef.current;
        const shouldClear =
          res.state.phase !== 'PLAYING' ||
          res.state.activePlayer !== prev.activePlayer ||
          action.type === 'END_TURN' ||
          action.type === 'UNDO_MOVE' ||
          action.type === 'MOVE' ||
          action.type === 'ATTACK' ||
          action.type === 'DEMOLISH_HIGH_GROUND' ||
          (action.type === 'USE_SKILL' &&
            action.actorId === curTarget.actorId &&
            action.skillId === curTarget.skillId) ||
          (action.type === 'SUNSET_UNIT' && action.unitId === curTarget.actorId);

        if (shouldClear) {
          setTargetingSkill(null);
        } else {
          const updatedActor = res.state.units[curTarget.actorId];
          if (!updatedActor || !isUnitActiveOnBoard(updatedActor)) {
            setTargetingSkill(null);
          } else {
            const isMyTurnNow =
              matchMode === 'hotseat'
                ? updatedActor.owner === res.state.activePlayer
                : res.state.activePlayer === effectiveViewer && updatedActor.owner === effectiveViewer;
            const refreshed = buildSkillPreview(
              res.state,
              data,
              updatedActor,
              curTarget.skillId,
              isMyTurnNow,
              effectiveViewer
            );
            setTargetingSkill(
              curTarget.selectedTargets
                ? { ...refreshed, selectedTargets: curTarget.selectedTargets }
                : refreshed
            );
          }
        }
      }

      if (action.type === 'END_TURN' || action.type === 'UNDO_MOVE' || res.state.phase === 'FINISHED') {
        setHoveredTile(null, null);
      }

      // Hotseat privacy curtain when turn swaps between humans
      if (
        matchMode === 'hotseat' &&
        prev.phase === 'PLAYING' &&
        res.state.phase === 'PLAYING' &&
        prev.activePlayer !== res.state.activePlayer
      ) {
        setViewerPlayer(res.state.activePlayer);
        setSelectedUnitId(null);
        setUnitSheetState(0);
        setTargetingSkill(null);
        setHoveredTile(null, null);
        setPrivacyCurtainOpen(true);
      }

      processEvents(prev, res.state, res.events, action);
      return { ok: true };
    },
    [data, enqueueBanner, matchMode, prefs.vignetteSpeed, processEvents, pushToast, setHoveredTile, spriteIndex, viewerPlayer]
  );

  const dispatchActionRef = useRef(dispatchAction);
  dispatchActionRef.current = dispatchAction;

  const attachNetTransport = useCallback(
    (transport: NetTransport | null) => {
      detachNetTransportListeners();
      activeNetTransportRef.current = transport;
      if (!transport) return;

      const unsubs: Array<() => void> = [];

      // Play P2P connected SFX when peer links (DI-06)
      unsubs.push(
        transport.onStatus((status, detail) => {
          if (status === 'connected') {
            audioEngine.playSfx('sfx_p2p_connected');
          } else if (status === 'disconnected' && detail) {
            pushToast(detail, 'warn');
          }
        })
      );

      // Apply incoming remote NetMessages without echo loops (SN-01)
      unsubs.push(
        transport.onMessage((msg: NetMessage) => {
          if (msg.type === 'BLIND_PICK_REVEAL') {
            dispatchActionRef.current(
              { type: 'PICK_GODDESS', player: msg.player, goddessId: msg.goddessId },
              { fromRemote: true }
            );
          } else if (msg.type === 'DRAFT_SUBMIT') {
            dispatchActionRef.current(
              { type: 'SUBMIT_DRAFT', player: msg.player, unitIds: msg.unitIds },
              { fromRemote: true }
            );
          } else if (msg.type === 'ACTION') {
            const res = dispatchActionRef.current(msg.action, { fromRemote: true });
            if (res.ok && msg.stateHashAfter && isRichNetTransport(transport)) {
              const cur = gameStateRef.current;
              if (cur) {
                const actualHash = cur.stateHash || computeStateHash(cur);
                const ok = transport.verifyActionStateHash(
                  msg.packetHex ?? '',
                  actualHash,
                  msg.stateHashAfter,
                  cur.actionSeq
                );
                if (!ok) {
                  transport.requestResync('State hash mismatch', cur.actionSeq, actualHash);
                }
              }
            }
          }
        })
      );

      // Wire RichNetTransport envelopes for DEPLOY_BATCH & STATE_RESYNC (SN-01)
      if (isRichNetTransport(transport)) {
        unsubs.push(
          transport.onEnvelope((env) => {
            if (env.type === 'DEPLOY_BATCH') {
              const payload = env.payload as {
                player: PlayerId;
                placements: Array<{ unitId: string; x: number; y: number }>;
                confirm: boolean;
              };
              for (const pl of payload.placements) {
                dispatchActionRef.current(
                  { type: 'PLACE_UNIT', player: payload.player, ...pl },
                  { fromRemote: true }
                );
              }
              if (payload.confirm) {
                dispatchActionRef.current(
                  { type: 'CONFIRM_DEPLOY', player: payload.player },
                  { fromRemote: true }
                );
              }
            } else if (env.type === 'STATE_RESYNC_REQUEST') {
              const req = env.payload as { player: PlayerId };
              const cur = gameStateRef.current;
              if (cur && transport.getRole() === 'host') {
                transport.sendResyncSnapshot(cur, req.player);
              }
            } else if (env.type === 'STATE_RESYNC_SNAPSHOT') {
              const snap = env.payload as { state: GameState };
              if (snap.state && snap.state.matchId === gameStateRef.current?.matchId) {
                gameStateRef.current = snap.state;
                setGameState(snap.state);
                pushToast('Board state resynchronized with host.', 'info');
              }
            }
          })
        );
        unsubs.push(
          transport.onStateMismatch((info) => {
            const cur = gameStateRef.current;
            if (cur) {
              transport.requestResync(
                `Hash mismatch on ${info.actionType}`,
                cur.actionSeq,
                cur.stateHash
              );
            }
          })
        );
      }

      netTransportUnsubsRef.current = unsubs;
    },
    [detachNetTransportListeners, pushToast]
  );

  // --- Start Match Helper ---
  const startMatch = useCallback(
    async (
      override?: Partial<MatchSetupConfig> & {
        matchSeed?: number;
        viewerPlayer?: PlayerId;
        transport?: NetTransport | null;
      }
    ) => {
      if (!data || startingMatchRef.current) return;
      startingMatchRef.current = true;
      const myMatchSeq = ++matchSeqRef.current;
      try {
        const merged: MatchSetupConfig = { ...setupConfig, ...override };
        const feedSnapshot =
          marketFeed?.state ??
          (await loadMarketState({ readPrimary: readPrimaryMarketState })).state;

        // Preload tactical AI asynchronously for vs-AI modes (PF-01)
        if (
          merged.mode !== 'hotseat' &&
          merged.mode !== 'online' &&
          merged.mode !== 'ranked_online'
        ) {
          await ensureAIControllerLoaded();
        }

        let cfg: MatchSetupConfig = merged;
        let seed =
          override?.matchSeed ??
          (((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1);
        let activeChallenge: DailyChallenge | null = null;
        let rankedMeta: ActiveRankedMatchMeta | null = null;

        if (merged.mode === 'daily') {
          const aiMod = await import('../ai');
          activeChallenge = aiMod.createDailyChallenge(feedSnapshot, data);
          seed = activeChallenge.seed;
          cfg = {
            ...merged,
            mode: 'daily',
            tier: activeChallenge.tier,
            mapId: activeChallenge.mapId,
            difficulty: activeChallenge.difficulty,
            marketMode: activeChallenge.fogOfWarActive ? 'fow' : 'open',
            enableV11Terrain: activeChallenge.enableV11Terrain,
            enableVixHazards: activeChallenge.enableVixHazards,
            neutralMarketMode: false,
          };
        } else if (merged.mode === 'ranked_skirmish') {
          const rankCfg = rankingConfigRef.current;
          const currentRank = ensureCurrentQuarterSeason(rankStateRef.current, new Date(), rankCfg).state;
          const rolled = selectScaledRankedAi(currentRank.paper.shares, rankCfg);
          const activeLimited = getActiveLimitedTimeBoards();
          const tierMapIds = new Set(
            data.mapIndex.maps
              .filter((m) => m.tier === merged.tier && isMapAvailableNow(m))
              .map((m) => m.map_id)
          );
          for (const b of activeLimited) {
            if (b.tier === merged.tier) {
              tierMapIds.add(b.mapId);
            }
          }
          const tierPool = Array.from(tierMapIds);
          const requestedMapId = override?.mapId ? normalizeMapId(override.mapId) : undefined;
          const pickedMapId =
            requestedMapId && tierMapIds.has(requestedMapId)
              ? requestedMapId
              : tierPool.length > 0
                ? tierPool[Math.floor(Math.random() * tierPool.length)]
                : data.mapIndex.maps.find((m) => isMapAvailableNow(m))?.map_id ?? data.mapIndex.maps[0]?.map_id;
          const playlistDef = RANKED_PLAYLISTS.find((p) => p.id === merged.tier);
          rankedMeta = {
            track: 'paper',
            playlistName: playlistDef?.name ?? merged.tier,
            tier: merged.tier,
            opponentId: rolled.opponent.id,
            opponentLabel: rolled.opponent.label,
            opponentShares: rolled.opponent.shares,
          };
          cfg = {
            ...merged,
            mode: 'ranked_skirmish',
            tier: merged.tier,
            mapId: pickedMapId ?? merged.mapId,
            difficulty: rolled.difficulty,
            marketMode: 'auto',
            enableV11Terrain: true,
            enableVixHazards: true,
            neutralMarketMode: false,
          };
        }

        // Redirect retired legacy map IDs (e.g. medium_holiday_exchange -> medium_polar_express_depot)
        cfg = { ...cfg, mapId: normalizeMapId(cfg.mapId) };

        // Guarantee mapId belongs to the selected tier and is currently in season
        const isRequestedLimitedBoardActive = getActiveLimitedTimeBoards().some(
          (b) => b.mapId === cfg.mapId && b.tier === cfg.tier
        );
        const mapEntry = data.mapIndex.maps.find((m) => m.map_id === cfg.mapId);
        if (
          !isRequestedLimitedBoardActive &&
          (!mapEntry || mapEntry.tier !== cfg.tier || !isMapAvailableNow(mapEntry))
        ) {
          const fallbackForTier = data.mapIndex.maps.find(
            (m) => m.tier === cfg.tier && isMapAvailableNow(m)
          );
          if (fallbackForTier) {
            cfg = { ...cfg, mapId: fallbackForTier.map_id };
          }
        }

        rankedSkirmishSessionIdRef.current = null;
        if (cfg.mode === 'ranked_skirmish' && authUserRef.current) {
          const reqDifficulty = rankedMeta?.opponentId ?? cfg.difficulty;
          const reqMapId = cfg.mapId;
          void loadFirebase()
            .then((fb) =>
              fb.rankedClient.startRankedSkirmish({
                aiDifficulty: reqDifficulty,
                mapId: reqMapId,
                mode: 'ranked',
              })
            )
            .then((res) => {
              // Guard against stale response if user left or started a newer match (SN-18)
              if (matchSeqRef.current === myMatchSeq && res?.sessionId) {
                rankedSkirmishSessionIdRef.current = res.sessionId;
              }
            })
            .catch(() => {
              // Non-fatal on Starter Tier where Cloud Functions v2 are not deployed
            });
        }

        dailyChallengeRef.current = activeChallenge;
        activeRankedMatchMetaRef.current = rankedMeta;
        setActiveRankedMatchMeta(rankedMeta);
        setSetupConfigState(cfg);

        const mapDef = await ensureMapLoaded(cfg.mapId);
        if (!mapDef) {
          pushToast(`Failed to load map "${cfg.mapId}"`, 'error');
          return;
        }

        const fogActive =
          cfg.marketMode === 'fow'
            ? true
            : cfg.marketMode === 'open'
              ? false
              : feedSnapshot.fog_of_war_active;

        const initial = createInitialState({
          data,
          mapDef,
          matchSeed: seed,
          marketState: feedSnapshot,
          matchId: `nto_${cfg.mode}_${seed.toString(36)}`,
          rules: {
            tier: cfg.tier,
            mapId: cfg.mapId,
            enableV11Terrain: cfg.enableV11Terrain,
            enableVixHazards: cfg.enableVixHazards,
            fogOfWarActive: fogActive,
            neutralMarketMode: cfg.neutralMarketMode,
            isRanked: cfg.mode === 'ranked_skirmish' || cfg.mode === 'ranked_online',
            allowUndoMove: true,
          },
        });

        const parsed = parseMapGrid(mapDef, {
          enableV11Terrain: cfg.enableV11Terrain,
          enableVixHazards: cfg.enableVixHazards,
          vixRegime: prefs.vixRegimeOverride ?? feedSnapshot.vix.regime,
        });

        replayActionsRef.current = [];
        setCurrentReplayLog(null);
        prewarmedKeyRef.current = '';
        hyperscalesThisMatchRef.current = 0;
        recordedCareerMatchIdRef.current = null;
        recordedRankMatchIdRef.current = null;
        if (cfg.mode !== 'ranked_online') {
          rankedOnlineMatchRef.current = null;
        }
        if (cfg.mode === 'online' || cfg.mode === 'ranked_online') {
          attachNetTransport(override?.transport ?? rankedTransportRef.current ?? null);
        } else {
          attachNetTransport(null);
        }

        const initialViewer: PlayerId = override?.viewerPlayer ?? 'p1';
        clearToasts();
        setMatchMode(cfg.mode);
        setGameState(initial);
        gameStateRef.current = initial;
        setParsedMap(parsed);
        setViewerPlayer(initialViewer);
        setHotseatDraftPlayer('p1');
        setSelectedUnitId(null);
        setHoveredTile(null, null);
        setPendingDeployUnitId(null);
        setTargetingSkill(null);
        setUnitSheetState(0);
        activeDrawerRef.current = null;
        setActiveDrawer(null);
        setSetupModalOpen(false);
        setOnlineModalOpen(false);
        setRankingsModalOpen(false);
        setAccountModalOpen(false);
        setRankedPlaylistModalTrack(null);
        setRankedPlaylistFeaturedMapId(null);
        setRankedPlaylistFeaturedMapIds([]);
        setLastMatchRankSummary(null);
        setAiThinking(false);
        clearTheaterQueues();
        setBoardEvents([]);
        setPrivacyCurtainOpen(false);
        setTutorialStep(cfg.mode === 'tutorial' ? 0 : null);
        setScreen('draft');
        audioEngine.playSfx('sfx_ui_confirm');
        if (activeChallenge) {
          pushToast(`${activeChallenge.title} — ${activeChallenge.modifierFlavor}`, 'bull');
        } else if (rankedMeta) {
          pushToast(
            `Ranked Skirmish · ${rankedMeta.playlistName} vs ${rankedMeta.opponentLabel} (${rankedMeta.opponentShares.toLocaleString('en-US')} Shares)`,
            'info'
          );
        }
      } finally {
        startingMatchRef.current = false;
      }
    },
    [
      attachNetTransport,
      clearTheaterQueues,
      clearToasts,
      data,
      ensureMapLoaded,
      marketFeed,
      prefs.vixRegimeOverride,
      pushToast,
      setHoveredTile,
      setupConfig,
    ]
  );

  const startQuickSkirmish = useCallback(async () => {
    setSetupConfigState((prev) => ({ ...prev, mode: 'skirmish' }));
    setSetupModalOpen(true);
  }, []);

  const startRankedSkirmish = useCallback(
    async (tier: MatchTierId, forcedMapId?: string) => {
      await startMatch({
        mode: 'ranked_skirmish',
        tier,
        ...(forcedMapId ? { mapId: forcedMapId } : {}),
      });
    },
    [startMatch]
  );

  const startRankedOnlineQueue = useCallback(
    async (
      tier: MatchTierId,
      forcedMapId?: string,
      rotationTargets?: ReadonlyArray<{ playlistId: MatchTierId; mapId: string }>
    ): Promise<void> => {
      if (!data) return;

      let user = authUserRef.current;
      if (!user) {
        const signedIn = await signInWithGoogle();
        user = authUserRef.current;
        if (!signedIn || !user) {
          setAccountModalOpen(true);
          pushToast('Sign in with Google to enter Ranked Online matchmaking.', 'warn');
          return;
        }
      }

      await cancelRankedOnlineQueue();

      const validRotation =
        Array.isArray(rotationTargets) && rotationTargets.length > 1
          ? rotationTargets
              .map((t) => ({ playlistId: t.playlistId, mapId: normalizeMapId(t.mapId) }))
              .filter((target) => {
                const entry = data.mapIndex.maps.find((m) => m.map_id === target.mapId);
                if (entry && entry.tier === target.playlistId && isMapAvailableNow(entry)) {
                  return true;
                }
                return getActiveLimitedTimeBoards().some(
                  (b) => b.tier === target.playlistId && b.mapId === target.mapId
                );
            })
          : [];

      const tierMapSet = new Set(
        data.mapIndex.maps
          .filter((m) => m.tier === tier && isMapAvailableNow(m))
          .map((m) => m.map_id)
      );
      for (const b of getActiveLimitedTimeBoards()) {
        if (b.tier === tier) {
          tierMapSet.add(b.mapId);
        }
      }
      const lockedMapId =
        validRotation.length === 0 && forcedMapId && tierMapSet.has(forcedMapId)
          ? forcedMapId
          : undefined;
      const mapIdsForTier = lockedMapId ? [lockedMapId] : Array.from(tierMapSet);

      rankedQueueSearchWindowRef.current = computeRankedSearchWindow(0);
      setRankedQueueState({
        status: 'searching',
        playlistId: tier,
        elapsedSec: 0,
        searchWindow: rankedQueueSearchWindowRef.current,
        opponentHandle: null,
        opponentShares: null,
        roomCode: null,
        error: null,
      });

      const onPageHide = () => {
        const h = rankedQueueHandleRef.current;
        if (h) {
          void h.cancel().catch(() => {});
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', onPageHide, { once: true });
      }

      rankedQueueTimerRef.current = window.setInterval(() => {
        setRankedQueueState((prev) => {
          if (prev.status !== 'searching') return prev;
          const nextElapsed = prev.elapsedSec + 1;
          const nextWindow = computeRankedSearchWindow(nextElapsed);
          if (nextWindow > rankedQueueSearchWindowRef.current) {
            rankedQueueSearchWindowRef.current = nextWindow;
            const activeHandle = rankedQueueHandleRef.current;
            if (activeHandle?.expandSearch) {
              void activeHandle.expandSearch(nextWindow);
            }
          }
          return {
            ...prev,
            elapsedSec: nextElapsed,
            searchWindow: nextWindow,
          };
        });
      }, 1000);

      try {
        const fb = await loadFirebase();
        const handle = await fb.joinOrCreateRankedQueue({
          uid: user.uid,
          traderHandle: traderHandleRef.current,
          tradingShares: rankStateRef.current.trading.shares,
          playlistId: tier,
          mapIdsForTier,
          requiredMapId: lockedMapId,
          rotationCandidates: validRotation.length > 1 ? validRotation : undefined,
          maxSharesDiff: rankedQueueSearchWindowRef.current,
          onMatched: (ticket: RankedQueueTicket, role: 'host' | 'guest') => {
            if (typeof window !== 'undefined') {
              window.removeEventListener('pagehide', onPageHide);
            }
            stopRankedQueueTimer();
            const opponentUid = role === 'host' ? ticket.guestUid : ticket.hostUid;
            const opponentHandle = role === 'host' ? ticket.guestHandle : ticket.hostHandle;
            const opponentShares = role === 'host' ? ticket.guestShares : ticket.hostShares;

            rankedOnlineMatchRef.current = {
              opponentUid,
              opponentHandle,
              opponentShares,
              ticketId: ticket.ticketId,
              role,
            };

            setRankedQueueState((prev) => ({
              ...prev,
              status: 'matched',
              playlistId: ticket.playlistId,
              opponentHandle,
              opponentShares,
              roomCode: ticket.roomCode,
              error: null,
            }));

            void (async () => {
              try {
                setRankedQueueState((prev) => ({
                  ...prev,
                  status: 'connecting',
                  opponentHandle,
                  opponentShares,
                  roomCode: ticket.roomCode,
                  error: null,
                }));

                const transport = await createTransportAsync();
                rankedTransportRef.current = transport;
                if (role === 'host') {
                  await transport.createRoom(ticket.roomCode);
                } else {
                  await transport.joinRoom(ticket.roomCode);
                }

                setOnlineRoomCode(ticket.roomCode);
                setRankedPlaylistModalTrack(null);
                setRankedPlaylistFeaturedMapId(null);
                setRankedPlaylistFeaturedMapIds([]);
                await startMatch({
                  mode: 'ranked_online',
                  tier: ticket.playlistId,
                  mapId: ticket.mapId,
                  matchSeed: ticket.matchSeed,
                  viewerPlayer: role === 'host' ? 'p1' : 'p2',
                  transport,
                });
                setRankedQueueState(IDLE_RANKED_QUEUE_STATE);
                pushToast(
                  `Matched vs ${opponentHandle} (${opponentShares.toLocaleString('en-US')} Shares) · Room ${ticket.roomCode}`,
                  'bull'
                );
              } catch (err) {
                const msg =
                  err instanceof Error ? err.message : 'Failed to connect PeerJS room.';
                setRankedQueueState((prev) => ({
                  ...prev,
                  status: 'error',
                  error: msg,
                }));
                pushToast(`Ranked Online connection error: ${msg}`, 'error');
              }
            })();
          },
          onError: (err: Error) => {
            if (typeof window !== 'undefined') {
              window.removeEventListener('pagehide', onPageHide);
            }
            stopRankedQueueTimer();
            setRankedQueueState((prev) => ({
              ...prev,
              status: 'error',
              error: err.message,
            }));
            pushToast(`Ranked queue error: ${err.message}`, 'error');
          },
        });
        rankedQueueHandleRef.current = handle;
      } catch (err) {
        if (typeof window !== 'undefined') {
          window.removeEventListener('pagehide', onPageHide);
        }
        stopRankedQueueTimer();
        const msg = err instanceof Error ? err.message : 'Failed to join Ranked Online queue.';
        setRankedQueueState({
          ...IDLE_RANKED_QUEUE_STATE,
          status: 'error',
          playlistId: tier,
          error: msg,
        });
        pushToast(msg, 'error');
      }
    },
    [cancelRankedOnlineQueue, data, pushToast, signInWithGoogle, startMatch, stopRankedQueueTimer]
  );

  const startDailyChallenge = useCallback(async () => {
    await startMatch({ mode: 'daily' });
  }, [startMatch]);

  const startTutorialMatch = useCallback(async () => {
    if (!data || startingMatchRef.current) return;
    startingMatchRef.current = true;
    matchSeqRef.current++;
    try {
      await ensureAIControllerLoaded();
      const mapDef = await ensureMapLoaded('small_silicon_strip');
      if (!mapDef) return;
      const feedSnapshot = marketFeed?.state ?? (await loadMarketState({ readPrimary: readPrimaryMarketState })).state;
      const initial = createInitialState({
        data,
        mapDef,
        matchSeed: 20261219,
        marketState: feedSnapshot,
        matchId: 'nto_tutorial_small',
        rules: {
          tier: 'small',
          mapId: 'small_silicon_strip',
          enableV11Terrain: true,
          enableVixHazards: false,
          fogOfWarActive: false,
          neutralMarketMode: true,
          allowUndoMove: true,
        },
      });
      const parsed = parseMapGrid(mapDef, { enableV11Terrain: true, enableVixHazards: false });
      replayActionsRef.current = [];
      setCurrentReplayLog(null);
      prewarmedKeyRef.current = '';
      hyperscalesThisMatchRef.current = 0;
      recordedCareerMatchIdRef.current = null;
      recordedRankMatchIdRef.current = null;
      rankedOnlineMatchRef.current = null;
      attachNetTransport(null);
      clearTheaterQueues();
      clearToasts();
      setBoardEvents([]);
      setMatchMode('tutorial');
      setSetupConfigState((prev) => ({ ...prev, mode: 'tutorial', tier: 'small', mapId: 'small_silicon_strip' }));
      setGameState(initial);
      gameStateRef.current = initial;
      setParsedMap(parsed);
      setViewerPlayer('p1');
      setTutorialStep(0);
      setSelectedUnitId(null);
      setHoveredTile(null, null);
      setPendingDeployUnitId(null);
      setUnitSheetState(0);
      setTargetingSkill(null);
      activeDrawerRef.current = null;
      setActiveDrawer(null);
      setSetupModalOpen(false);
      setOnlineModalOpen(false);
      setRankingsModalOpen(false);
      setAccountModalOpen(false);
      setRankedPlaylistModalTrack(null);
      setActiveRankedMatchMeta(null);
      activeRankedMatchMetaRef.current = null;
      setLastMatchRankSummary(null);
      setPrivacyCurtainOpen(false);
      setAiThinking(false);
      setScreen('match');

      // Fast-track Appla vs Micro $24 preset and record every setup action in replayActionsRef (SN-11)
      const applyAndRecord = (cur: GameState, action: Action): GameState => {
        const res = applyAction(cur, action, data);
        if (!res.ok) return cur;
        const actorPlayer = action.player ?? cur.activePlayer;
        let packetHex: string | undefined;
        try {
          packetHex = packetToHex(
            encodeActionPacket(action, { player: actorPlayer, seed: res.state.matchSeed })
          );
        } catch {
          // Optional packet serialization fallback
        }
        replayActionsRef.current.push({
          seq: res.state.actionSeq,
          player: actorPlayer,
          action,
          packetHex,
          stateHashAfter: res.state.stateHash || computeStateHash(res.state),
          turn: res.state.turnNumber,
          round: res.state.round,
        });
        return res.state;
      };

      const ai = getAIController();
      const p1G = data.goddessesByFaction.Appla.id;
      const p2G = data.goddessesByFaction.Micro.id;
      let st = applyAndRecord(initial, { type: 'PICK_GODDESS', player: 'p1', goddessId: p1G });
      st = applyAndRecord(st, { type: 'PICK_GODDESS', player: 'p2', goddessId: p2G });
      st = applyAndRecord(st, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: getPresetFor('Appla', 'small').unitIds });
      st = applyAndRecord(st, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: getPresetFor('Micro', 'small').unitIds });
      for (const p of ai.deployUnits(st, 'p1', data, 'easy')) {
        st = applyAndRecord(st, { type: 'PLACE_UNIT', player: 'p1', ...p });
      }
      for (const p of ai.deployUnits(st, 'p2', data, 'easy')) {
        st = applyAndRecord(st, { type: 'PLACE_UNIT', player: 'p2', ...p });
      }
      st = applyAndRecord(st, { type: 'CONFIRM_DEPLOY', player: 'p1' });
      st = applyAndRecord(st, { type: 'CONFIRM_DEPLOY', player: 'p2' });
      setGameState(st);
      gameStateRef.current = st;
      prewarmMatchSprites(Object.values(st.units), spriteIndex);
      prewarmModelVariantSprites(Object.values(st.units), spriteIndex);
      void audioEngine.playMapMusic('small_silicon_strip', false, false);
      audioEngine.playSfx('sfx_tutorial_step');
      enqueueBanner({
        kind: 'OPENING_BELL',
        title: 'TUTORIAL MATCH — SILICON STRIP',
        subtitle: 'SMALL $24 · OPEN MARKET · FOLLOW THE COACH CARD',
      });
    } finally {
      startingMatchRef.current = false;
    }
  }, [attachNetTransport, clearTheaterQueues, clearToasts, data, enqueueBanner, ensureMapLoaded, marketFeed, setHoveredTile, spriteIndex]);

  const leaveMatchToTitle = useCallback(() => {
    matchSeqRef.current++;
    setScreen('title');
    setGameState(null);
    gameStateRef.current = null;
    prewarmedKeyRef.current = '';
    hyperscalesThisMatchRef.current = 0;
    recordedCareerMatchIdRef.current = null;
    recordedRankMatchIdRef.current = null;
    rankedSkirmishSessionIdRef.current = null;
    rankedOnlineMatchRef.current = null;
    detachNetTransportListeners();
    activeNetTransportRef.current = null;
    if (rankedTransportRef.current) {
      try {
        rankedTransportRef.current.disconnect();
      } catch {
        // Ignore teardown errors
      }
      rankedTransportRef.current = null;
    }
    setParsedMap(null);
    setSelectedUnitId(null);
    setHoveredTile(null, null);
    setPendingDeployUnitId(null);
    setUnitSheetState(0);
    setTargetingSkill(null);
    activeDrawerRef.current = null;
    setActiveDrawer(null);
    setAiThinking(false);
    clearTheaterQueues();
    clearToasts();
    setBoardEvents([]);
    setTutorialStep(null);
    setPrivacyCurtainOpen(false);
    setRankedPlaylistModalTrack(null);
    setActiveRankedMatchMeta(null);
    activeRankedMatchMetaRef.current = null;
    dailyChallengeRef.current = null;
    void audioEngine.playMusic(resolveTitleLobbyMusicTrackId(marketFeedRef.current?.state), {
      fadeMs: 500,
    });
  }, [clearTheaterQueues, clearToasts, detachNetTransportListeners, setHoveredTile]);

  // --- Draft & Deploy Flow Wrappers ---
  const submitBlindGoddessPick = useCallback(
    (goddessId: string, draftPlayer: PlayerId = 'p1') => {
      if (!data || !gameStateRef.current || gameStateRef.current.phase !== 'GODDESS_PICK') return;
      audioEngine.playSfx('sfx_ui_draft_pick');
      const res = dispatchAction({ type: 'PICK_GODDESS', player: draftPlayer, goddessId });
      if (!res.ok) return;

      // In vs-AI modes, let AI (or Daily Challenge) pick immediately after P1
      if (matchMode !== 'hotseat' && matchMode !== 'online' && matchMode !== 'ranked_online' && draftPlayer === 'p1') {
        const after = gameStateRef.current;
        if (after && !after.players.p2.goddessId) {
          const challenge = matchMode === 'daily' ? dailyChallengeRef.current : null;
          const aiGoddess =
            challenge?.enemyGoddessId ??
            getAIController().pickGoddess(
              after,
              'p2',
              data,
              setupConfig.difficulty
            );
          dispatchAction({ type: 'PICK_GODDESS', player: 'p2', goddessId: aiGoddess });
        }
      } else if (matchMode === 'hotseat') {
        setHotseatDraftPlayer(draftPlayer === 'p1' ? 'p2' : 'p1');
      }
    },
    [data, dispatchAction, matchMode, setupConfig.difficulty]
  );

  const submitArmyDraft = useCallback(
    (unitIds: string[], draftPlayer: PlayerId = 'p1') => {
      if (!data || !gameStateRef.current || gameStateRef.current.phase !== 'ARMY_DRAFT') return;
      const res = dispatchAction({ type: 'SUBMIT_DRAFT', player: draftPlayer, unitIds });
      if (!res.ok) return;
      audioEngine.playSfx('sfx_deploy_lock');

      if (matchMode !== 'hotseat' && matchMode !== 'online' && matchMode !== 'ranked_online' && draftPlayer === 'p1') {
        const after = gameStateRef.current;
        if (after && after.players.p2.draftUnitIds.length === 0) {
          const challenge = matchMode === 'daily' ? dailyChallengeRef.current : null;
          let submitted = false;
          if (challenge?.enemyArmyUnitIds?.length) {
            submitted = dispatchAction({
              type: 'SUBMIT_DRAFT',
              player: 'p2',
              unitIds: challenge.enemyArmyUnitIds,
            }).ok;
          }
          if (!submitted) {
            const aiUnits = getAIController().draftArmy(
              after,
              'p2',
              data,
              setupConfig.difficulty
            );
            dispatchAction({ type: 'SUBMIT_DRAFT', player: 'p2', unitIds: aiUnits });
          }
        }
        // Auto-deploy AI units on P2 rows
        const postDraft = gameStateRef.current;
        if (postDraft && postDraft.phase === 'DEPLOY') {
          const aiPlacements = getAIController().deployUnits(
            postDraft,
            'p2',
            data,
            setupConfig.difficulty
          );
          for (const pl of aiPlacements) {
            dispatchAction({ type: 'PLACE_UNIT', player: 'p2', ...pl });
          }
          dispatchAction({ type: 'CONFIRM_DEPLOY', player: 'p2' });
        }
      } else if (matchMode === 'hotseat') {
        setHotseatDraftPlayer(draftPlayer === 'p1' ? 'p2' : 'p1');
      }
    },
    [data, dispatchAction, matchMode, setupConfig.difficulty]
  );

  const autoDeployCurrentPlayer = useCallback(() => {
    if (!data || !gameStateRef.current || gameStateRef.current.phase !== 'DEPLOY') return;
    const p =
      matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
        ? viewerPlayer
        : 'p1';
    const placements = getAIController().deployUnits(
      gameStateRef.current,
      p,
      data,
      setupConfig.difficulty
    );
    let moved = 0;
    for (const pl of placements) {
      const cur = gameStateRef.current?.units[pl.unitId];
      if (!cur || (cur.x === pl.x && cur.y === pl.y)) continue;
      const res = dispatchAction({ type: 'PLACE_UNIT', player: p, ...pl });
      if (res.ok) moved++;
    }
    audioEngine.playSfx('sfx_unit_place');
    pushToast(moved > 0 ? `Auto-placed ${moved} unit${moved === 1 ? '' : 's'} into flank formation.` : 'Formation already optimized.', 'bull');
  }, [data, dispatchAction, matchMode, pushToast, setupConfig.difficulty, viewerPlayer]);

  const confirmDeployment = useCallback(() => {
    if (!gameStateRef.current || gameStateRef.current.phase !== 'DEPLOY') return;
    const p =
      matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
        ? viewerPlayer
        : 'p1';
    const res = dispatchAction({ type: 'CONFIRM_DEPLOY', player: p });
    if (!res.ok) return;
    audioEngine.playSfx('sfx_deploy_lock');
    setHoveredTile(null, null);
    if (matchMode === 'hotseat') {
      const nextSt = gameStateRef.current;
      if (nextSt.phase === 'DEPLOY') {
        const nextPlayer: PlayerId = p === 'p1' ? 'p2' : 'p1';
        const firstUnit = Object.values(nextSt.units).find((u) => u.owner === nextPlayer);
        setViewerPlayer(nextPlayer);
        setSelectedUnitId(null);
        setPendingDeployUnitId(firstUnit?.instanceId ?? null);
        setPrivacyCurtainOpen(true);
      } else if (nextSt.phase === 'PLAYING') {
        setViewerPlayer(nextSt.activePlayer);
        setSelectedUnitId(null);
        setPendingDeployUnitId(null);
        setPrivacyCurtainOpen(true);
      }
    }
  }, [dispatchAction, matchMode, setHoveredTile, viewerPlayer]);

  // --- Computed Board Tactical Overlays ---
  const selectedUnit: UnitInstance | null = useMemo(() => {
    if (!gameState || !selectedUnitId) return null;
    return gameState.units[selectedUnitId] ?? null;
  }, [gameState, selectedUnitId]);

  const reachableMoves = useMemo(() => {
    if (
      !gameState ||
      !selectedUnit ||
      gameState.phase !== 'PLAYING' ||
      (matchMode !== 'hotseat' && gameState.activePlayer !== viewerPlayer) ||
      selectedUnit.owner !== gameState.activePlayer ||
      selectedUnit.hasMovedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      targetingSkill !== null
    ) {
      return [];
    }
    const activeP = gameState.players[gameState.activePlayer];
    if (activeP.proPilotPromptPending) return [];
    const startFlank = getUnitPrimaryFlank(selectedUnit, gameState.flankColumns);
    const antitrustActive = isActiveEffectPresent(gameState, 'ANTITRUST_LAWSUIT');
    if (antitrustActive ? activeP.hype < 1 : activeP.flankCp[startFlank] < 1) {
      return [];
    }
    return getLegalMoves(gameState, selectedUnit.instanceId);
  }, [gameState, matchMode, selectedUnit, targetingSkill, viewerPlayer]);

  const attackableTargets = useMemo(() => {
    if (
      !gameState ||
      !data ||
      !selectedUnit ||
      gameState.phase !== 'PLAYING' ||
      (matchMode !== 'hotseat' && gameState.activePlayer !== viewerPlayer) ||
      selectedUnit.owner !== gameState.activePlayer ||
      selectedUnit.hasAttackedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      targetingSkill !== null
    ) {
      return [];
    }
    const activeP = gameState.players[gameState.activePlayer];
    if (activeP.proPilotPromptPending) return [];
    const startFlank = getUnitPrimaryFlank(selectedUnit, gameState.flankColumns);
    const needsCp =
      !selectedUnit.hasMovedThisTurn || isActiveEffectPresent(gameState, 'ANTITRUST_LAWSUIT');
    if (needsCp && activeP.flankCp[startFlank] < 1) {
      return [];
    }
    return getAttackableTargets(gameState, selectedUnit.instanceId);
  }, [gameState, data, matchMode, selectedUnit, targetingSkill, viewerPlayer]);

  const attackableTargetIds = useMemo(
    () => new Set(attackableTargets.map((fc) => fc.targetId)),
    [attackableTargets]
  );

  const attackableTiles = useMemo<GridPos[]>(() => {
    if (!gameState) return [];
    const out: GridPos[] = [];
    for (const fc of attackableTargets) {
      const u = gameState.units[fc.targetId];
      if (!u) continue;
      out.push({ x: u.x, y: u.y });
      if (u.footprint === '2x2') {
        out.push({ x: u.x + 1, y: u.y }, { x: u.x, y: u.y + 1 }, { x: u.x + 1, y: u.y + 1 });
      }
    }
    return out;
  }, [attackableTargets, gameState]);

  const toggleDemolishMode = useCallback(() => {
    setDemolishMode((v) => !v);
  }, []);

  const demolishableTargets = useMemo<DemolishStructureForecast[]>(() => {
    if (
      !gameState ||
      !selectedUnit ||
      gameState.phase !== 'PLAYING' ||
      (matchMode !== 'hotseat' && gameState.activePlayer !== viewerPlayer) ||
      selectedUnit.owner !== gameState.activePlayer ||
      selectedUnit.hasAttackedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      targetingSkill !== null
    ) {
      return [];
    }
    const activeP = gameState.players[gameState.activePlayer];
    if (activeP.proPilotPromptPending) return [];
    const startFlank = getUnitPrimaryFlank(selectedUnit, gameState.flankColumns);
    const needsCp =
      !selectedUnit.hasMovedThisTurn || isActiveEffectPresent(gameState, 'ANTITRUST_LAWSUIT');
    if (needsCp && activeP.flankCp[startFlank] < 1) {
      return [];
    }
    return getDemolishableHighGroundTargets(gameState, selectedUnit.instanceId);
  }, [gameState, matchMode, selectedUnit, targetingSkill, viewerPlayer]);

  const demolishableTiles = useMemo<GridPos[]>(() => {
    if (!gameState || !selectedUnit || demolishableTargets.length === 0) return [];
    if (demolishMode) {
      return demolishableTargets.map((d) => ({ x: d.x, y: d.y }));
    }
    return demolishableTargets
      .filter((d) =>
        d.unitsOnTile.some(
          (u) => u.owner !== selectedUnit.owner && !attackableTargetIds.has(u.instanceId)
        )
      )
      .map((d) => ({ x: d.x, y: d.y }));
  }, [attackableTargetIds, demolishMode, demolishableTargets, gameState, selectedUnit]);

  const skillTargetTiles = useMemo<{ allyTiles: GridPos[]; enemyTiles: GridPos[] }>(() => {
    if (!gameState || !targetingSkill || !targetingSkill.canCast || gameState.phase !== 'PLAYING') {
      return { allyTiles: [], enemyTiles: [] };
    }
    const allyTiles: GridPos[] = [];
    const enemyTiles: GridPos[] = [];
    const pushFootprint = (arr: GridPos[], u: UnitInstance) => {
      arr.push({ x: u.x, y: u.y });
      if (u.footprint === '2x2') {
        arr.push({ x: u.x + 1, y: u.y }, { x: u.x, y: u.y + 1 }, { x: u.x + 1, y: u.y + 1 });
      }
    };
    const isVisible = (u: UnitInstance): boolean =>
      u.owner === viewerPlayer ||
      !gameState.rules.fogOfWarActive ||
      isUnitVisibleToPlayer(gameState, viewerPlayer, u);

    const actor = gameState.units[targetingSkill.actorId];
    if (!actor || !isUnitActiveOnBoard(actor)) return { allyTiles, enemyTiles };
    const actorFlank = getFlankForUnitPos(gameState, { x: actor.x, y: actor.y });

    for (const u of Object.values(gameState.units)) {
      if (!isUnitActiveOnBoard(u) || !isVisible(u)) continue;

      if (targetingSkill.targetType === 'unit_ally') {
        if (
          u.owner === actor.owner &&
          (targetingSkill.skillId !== 'APP-SKL-2' || u.hp < u.maxHp)
        ) {
          pushFootprint(allyTiles, u);
        }
      } else if (targetingSkill.targetType === 'unit_enemy') {
        if (u.owner === actor.owner) continue;
        const isTwoDriveMasked =
          u.owner !== viewerPlayer && u.hiddenByTwoDrive && !u.revealedByPaidHype;
        if (!isTwoDriveMasked) {
          if (targetingSkill.skillId === 'MIC-SKL-2') {
            if (
              u.isUnstealable ||
              u.roleCategory === 'goddess' ||
              u.roleCategory === 'executive' ||
              u.roleCategory === 'signature' ||
              isLockdownImmune(u) ||
              u.hp * 2 > u.maxHp
            ) {
              continue;
            }
          } else if (targetingSkill.skillId === 'ALP-SKL-3') {
            if (
              u.isUnstealable ||
              u.roleCategory === 'goddess' ||
              u.roleCategory === 'executive' ||
              u.roleCategory === 'signature'
            ) {
              continue;
            }
          } else if (targetingSkill.skillId === 'NIV-SKL-1') {
            if (!canCudaLockTarget(u)) continue;
          } else if (targetingSkill.skillId === 'MET-EXC-2-ACT') {
            if (!isNonEliteCheck(u) || isLockdownImmune(u)) continue;
          }
        }
        pushFootprint(enemyTiles, u);
      } else if (targetingSkill.targetType === 'flank') {
        if (targetingSkill.skillId !== 'ALP-SKL-2' && u.owner !== actor.owner) {
          const isTwoDriveMasked =
            u.owner !== viewerPlayer && u.hiddenByTwoDrive && !u.revealedByPaidHype;
          if (!isTwoDriveMasked) {
            if (
              targetingSkill.skillId === 'MIC-SKL-3' &&
              (u.roleCategory === 'goddess' || u.roleCategory === 'signature' || isLockdownImmune(u))
            ) {
              continue;
            }
            if (targetingSkill.skillId === 'MET-SKL-2' && isLockdownImmune(u)) {
              continue;
            }
          }
          pushFootprint(enemyTiles, u);
        }
      } else if (targetingSkill.targetType === 'swap_two') {
        const isTwoDriveMasked =
          u.owner !== viewerPlayer && u.hiddenByTwoDrive && !u.revealedByPaidHype;
        if (!isTwoDriveMasked && !isNonEliteCheck(u)) continue;
        const uFlank = getFlankForUnitPos(gameState, { x: u.x, y: u.y });
        const step1 = (targetingSkill.selectedTargets ?? []).length === 0;
        if (step1 ? uFlank === actorFlank : uFlank !== actorFlank) {
          pushFootprint(u.owner === actor.owner ? allyTiles : enemyTiles, u);
        }
      }
    }

    return { allyTiles, enemyTiles };
  }, [gameState, targetingSkill, viewerPlayer]);

  const deployZones = useMemo<GridPos[]>(() => {
    if (!gameState || gameState.phase !== 'DEPLOY') return [];
    const p =
      matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
        ? viewerPlayer
        : 'p1';
    const rows = p === 'p2' ? [0, 1, 2] : [gameState.rows - 3, gameState.rows - 2, gameState.rows - 1];
    const out: GridPos[] = [];
    for (const y of rows) {
      for (let x = 0; x < gameState.cols; x++) {
        const t = gameState.tiles[y]?.[x];
        if (t && t !== 'river' && t !== 'wall') out.push({ x, y });
      }
    }
    return out;
  }, [gameState, matchMode, viewerPlayer]);

  // --- Brief reading beat after AI clash/cut-in queues drain ---
  const overlayBusy =
    activeClash !== null ||
    clashQueue.length > 0 ||
    activeCutIn !== null ||
    cutInQueue.length > 0;

  // Zero-Click Combat Forecast on hover over attackable enemy
  const activeForecast = useMemo<CombatForecast | null>(() => {
    if (
      !gameState ||
      !data ||
      !selectedUnit ||
      !selectedUnit.alive ||
      !isUnitActiveOnBoard(selectedUnit) ||
      selectedUnit.hasAttackedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      !hoveredTile ||
      gameState.phase !== 'PLAYING' ||
      (matchMode !== 'hotseat' && gameState.activePlayer !== viewerPlayer) ||
      Boolean(gameState.players[gameState.activePlayer].proPilotPromptPending) ||
      targetingSkill !== null ||
      overlayBusy ||
      privacyCurtainOpen ||
      activeDrawer !== null ||
      helpOpen ||
      activeBanner?.kind === 'VICTORY' ||
      activeBanner?.kind === 'DEFEAT' ||
      selectedUnit.owner !== gameState.activePlayer
    ) {
      return null;
    }
    const target = Object.values(gameState.units).find((u) => {
      if (!u.alive || !isUnitActiveOnBoard(u) || u.owner === selectedUnit.owner) return false;
      if (
        gameState.rules.fogOfWarActive &&
        !isUnitVisibleToPlayer(gameState, viewerPlayer, u)
      ) {
        return false;
      }
      if (u.footprint === '2x2') {
        return (
          hoveredTile.x >= u.x &&
          hoveredTile.x <= u.x + 1 &&
          hoveredTile.y >= u.y &&
          hoveredTile.y <= u.y + 1
        );
      }
      return u.x === hoveredTile.x && u.y === hoveredTile.y;
    });
    if (!target) return null;
    return forecastCombat(gameState, selectedUnit.instanceId, target.instanceId);
  }, [
    activeBanner?.kind,
    activeDrawer,
    data,
    gameState,
    helpOpen,
    hoveredTile,
    matchMode,
    overlayBusy,
    privacyCurtainOpen,
    selectedUnit,
    targetingSkill,
    viewerPlayer,
  ]);

  const hoveredDemolishForecast = useMemo<DemolishStructureForecast | null>(() => {
    if (
      !gameState ||
      !selectedUnit ||
      !hoveredTile ||
      gameState.phase !== 'PLAYING' ||
      targetingSkill !== null ||
      overlayBusy ||
      privacyCurtainOpen ||
      activeDrawer !== null ||
      helpOpen ||
      selectedUnit.owner !== gameState.activePlayer ||
      demolishableTargets.length === 0
    ) {
      return null;
    }
    const match = demolishableTargets.find(
      (d) => d.x === hoveredTile.x && d.y === hoveredTile.y
    );
    if (!match) return null;
    if (demolishMode || activeForecast?.reason === 'HIGH_GROUND_TARGET_BLOCKED') {
      return match;
    }
    return null;
  }, [
    activeDrawer,
    activeForecast?.reason,
    demolishMode,
    demolishableTargets,
    gameState,
    helpOpen,
    hoveredTile,
    overlayBusy,
    privacyCurtainOpen,
    selectedUnit,
    targetingSkill,
  ]);

  // --- Board Interaction Handlers ---
  const handleUnitClick = useCallback(
    (unitId: string, pos: GridPos) => {
      const st = gameStateRef.current;
      if (!st) return;
      const clicked = st.units[unitId];
      if (!clicked) return;

      if (st.phase === 'DEPLOY') {
        const localDeployPlayer =
          matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
            ? viewerPlayer
            : 'p1';
        if (clicked.owner === localDeployPlayer) {
          setPendingDeployUnitId(unitId);
          setSelectedUnitId(unitId);
          audioEngine.playSfx('sfx_unit_select');
        }
        return;
      }

      if (st.phase !== 'PLAYING') return;
      const isLocalTurn = matchMode === 'hotseat' || st.activePlayer === viewerPlayer;

      // Active skill targeting mode
      if (isLocalTurn && targetingSkill) {
        if (!targetingSkill.canCast) {
          audioEngine.playSfx('sfx_ui_invalid');
          if (targetingSkill.disabledReason) {
            pushToast(targetingSkill.disabledReason, 'warn');
          }
          return;
        }
        if (targetingSkill.targetType === 'none' || targetingSkill.targetType === 'sunset_self') {
          return;
        }
        if (targetingSkill.targetType === 'swap_two') {
          const actor = st.units[targetingSkill.actorId];
          if (!actor || !isUnitActiveOnBoard(actor)) {
            setTargetingSkill(null);
            return;
          }
          const actorFlank = getFlankForUnitPos(st, { x: actor.x, y: actor.y });
          const clickedFlank = getFlankForUnitPos(st, pos);
          const picked = targetingSkill.selectedTargets ?? [];

          if (picked.length === 0) {
            if (!isUnitActiveOnBoard(clicked) || !isNonEliteCheck(clicked)) {
              audioEngine.playSfx('sfx_ui_invalid');
              pushToast('Step 1/2: Select a non-Elite unit inside Bucky\'s flank.', 'error');
              return;
            }
            if (clickedFlank !== actorFlank) {
              audioEngine.playSfx('sfx_ui_invalid');
              pushToast(
                `Step 1/2: First unit must be in Bucky's flank (${FLANK_NAMES[actorFlank]}).`,
                'error'
              );
              return;
            }
            setTargetingSkill({ ...targetingSkill, selectedTargets: [unitId] });
            audioEngine.playSfx('sfx_unit_select');
            pushToast(
              `Step 2/2: ${clicked.name} selected — pick a non-Elite unit in another flank!`,
              'bull'
            );
            return;
          }

          const firstId = picked[0];
          if (unitId === firstId) {
            setTargetingSkill({ ...targetingSkill, selectedTargets: [] });
            audioEngine.playSfx('sfx_ui_click');
            pushToast(`Deselected ${clicked.name} — choose 1st unit in ${FLANK_NAMES[actorFlank]}.`, 'info');
            return;
          }
          if (!isUnitActiveOnBoard(clicked) || !isNonEliteCheck(clicked)) {
            audioEngine.playSfx('sfx_ui_invalid');
            pushToast('Step 2/2: Second target must be an active non-Elite unit.', 'error');
            return;
          }
          if (clickedFlank === actorFlank) {
            audioEngine.playSfx('sfx_ui_invalid');
            pushToast(
              `Step 2/2: Second unit must be in a flank OTHER than ${FLANK_NAMES[actorFlank]}.`,
              'error'
            );
            return;
          }
          const res = dispatchAction({
            type: 'USE_SKILL',
            player: st.activePlayer,
            actorId: targetingSkill.actorId,
            skillId: targetingSkill.skillId,
            targetUnitId: firstId,
            secondaryUnitId: unitId,
          });
          if (res.ok) setTargetingSkill(null);
          return;
        }

        if (targetingSkill.targetType === 'flank') {
          const flank = getFlankForUnitPos(st, pos);
          const res = dispatchAction({
            type: 'USE_SKILL',
            player: st.activePlayer,
            actorId: targetingSkill.actorId,
            skillId: targetingSkill.skillId,
            targetFlank: flank,
          });
          if (res.ok) setTargetingSkill(null);
          return;
        }

        if (
          targetingSkill.targetType === 'unit_ally' ||
          targetingSkill.targetType === 'unit_enemy' ||
          targetingSkill.targetType === 'unit_any'
        ) {
          const res = dispatchAction({
            type: 'USE_SKILL',
            player: st.activePlayer,
            actorId: targetingSkill.actorId,
            skillId: targetingSkill.skillId,
            targetUnitId: unitId,
          });
          if (res.ok) setTargetingSkill(null);
          return;
        }
      }

      // Attack enemy if currently selected unit can attack it
      if (isLocalTurn && selectedUnitId && attackableTargetIds.has(unitId)) {
        const res = dispatchAction({
          type: 'ATTACK',
          player: st.activePlayer,
          attackerId: selectedUnitId,
          targetId: unitId,
        });
        if (res.ok) {
          setSelectedUnitId(null);
          setDemolishMode(false);
          setHoveredTile(null, null);
          if (isMobile) setUnitSheetState(0);
        }
        return;
      }

      // Demolish high-ground building when clicking a blocked enemy standing on it
      if (isLocalTurn && selectedUnitId && demolishableTargets.length > 0) {
        const clickedUnit = st.units[unitId];
        if (clickedUnit && clickedUnit.owner !== st.activePlayer) {
          const hit = demolishableTargets.find((d) => {
            if (clickedUnit.footprint === '2x2') {
              return (
                d.x >= clickedUnit.x &&
                d.x <= clickedUnit.x + 1 &&
                d.y >= clickedUnit.y &&
                d.y <= clickedUnit.y + 1
              );
            }
            return d.x === clickedUnit.x && d.y === clickedUnit.y;
          });
          if (hit) {
            const res = dispatchAction({
              type: 'DEMOLISH_HIGH_GROUND',
              player: st.activePlayer,
              attackerId: selectedUnitId,
              targetX: hit.x,
              targetY: hit.y,
            });
            if (res.ok) {
              setSelectedUnitId(null);
              setDemolishMode(false);
              setHoveredTile(null, null);
              if (isMobile) setUnitSheetState(0);
            }
            return;
          }
        }
      }

      // Otherwise select / inspect unit
      setSelectedUnitId(unitId);
      setDemolishMode(false);
      if (!isMobile) {
        hoveredTileRef.current = pos;
        setHoveredTileState(pos);
      } else {
        setHoveredTile(null, null);
      }
      audioEngine.playSfx('sfx_unit_select');
      if (isMobile) {
        setActiveDrawer(null);
        setUnitSheetState(1);
      }
    },
    [attackableTargetIds, demolishableTargets, dispatchAction, isMobile, matchMode, pushToast, selectedUnitId, setHoveredTile, targetingSkill, viewerPlayer]
  );

  const handleTileClick = useCallback(
    (pos: GridPos) => {
      const st = gameStateRef.current;
      if (!st) return;

      if (st.phase === 'DEPLOY') {
        const activeDeployId = pendingDeployUnitId ?? selectedUnitId;
        if (activeDeployId) {
          const p =
            matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
              ? viewerPlayer
              : 'p1';
          const res = dispatchAction({
            type: 'PLACE_UNIT',
            player: p,
            unitId: activeDeployId,
            x: pos.x,
            y: pos.y,
          });
          if (res.ok) {
            audioEngine.playSfx('sfx_unit_place');
          }
        }
        return;
      }

      if (st.phase !== 'PLAYING') return;
      const isLocalTurn = matchMode === 'hotseat' || st.activePlayer === viewerPlayer;

      // Active preview/targeting mode
      if (isLocalTurn && targetingSkill) {
        if (!targetingSkill.canCast) {
          audioEngine.playSfx('sfx_ui_invalid');
          if (targetingSkill.disabledReason) {
            pushToast(targetingSkill.disabledReason, 'warn');
          }
          return;
        }
        if (targetingSkill.targetType === 'tile') {
          const res = dispatchAction({
            type: 'USE_SKILL',
            player: st.activePlayer,
            actorId: targetingSkill.actorId,
            skillId: targetingSkill.skillId,
            targetPos: pos,
          });
          if (res.ok) setTargetingSkill(null);
          return;
        }
        if (targetingSkill.targetType === 'flank') {
          const flank = getFlankForUnitPos(st, pos);
          const res = dispatchAction({
            type: 'USE_SKILL',
            player: st.activePlayer,
            actorId: targetingSkill.actorId,
            skillId: targetingSkill.skillId,
            targetFlank: flank,
          });
          if (res.ok) setTargetingSkill(null);
          return;
        }
        // Keep preview/unit-targeting open on stray empty tile clicks (Esc / Cancel exits)
        return;
      }

      // Demolish high-ground building when demolishMode is active
      if (isLocalTurn && selectedUnitId && demolishMode) {
        const hit = demolishableTargets.find((d) => d.x === pos.x && d.y === pos.y);
        if (hit) {
          const res = dispatchAction({
            type: 'DEMOLISH_HIGH_GROUND',
            player: st.activePlayer,
            attackerId: selectedUnitId,
            targetX: hit.x,
            targetY: hit.y,
          });
          if (res.ok) {
            setDemolishMode(false);
            setSelectedUnitId(null);
            setHoveredTile(null, null);
            if (isMobile) setUnitSheetState(0);
          }
          return;
        }
      }

      // Move selected unit to reachable tile
      if (isLocalTurn && selectedUnitId) {
        const moveMatch = reachableMoves.find((m) => m.x === pos.x && m.y === pos.y);
        if (moveMatch) {
          dispatchAction({
            type: 'MOVE',
            player: st.activePlayer,
            unitId: selectedUnitId,
            toX: pos.x,
            toY: pos.y,
            path: moveMatch.path,
          });
          return;
        }
      }

      // Empty tile tap deselects & auto-dismisses mobile unit sheet
      setSelectedUnitId(null);
      setTargetingSkill(null);
      setDemolishMode(false);
      if (isMobile) {
        setUnitSheetState(0);
        setHoveredTile(null, null);
      }
    },
    [demolishMode, demolishableTargets, dispatchAction, isMobile, matchMode, pendingDeployUnitId, pushToast, reachableMoves, selectedUnitId, setHoveredTile, targetingSkill, viewerPlayer]
  );

  // --- Action Shortcuts ---
  const cycleNextReadyUnit = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    const readyUnits = Object.values(st.units).filter(
      (u) => u.alive && u.owner === st.activePlayer && !u.hasActivatedThisTurn
    );
    if (readyUnits.length === 0) return;
    const idx = readyUnits.findIndex((u) => u.instanceId === selectedUnitId);
    const next = readyUnits[(idx + 1) % readyUnits.length];
    setSelectedUnitId(next.instanceId);
    audioEngine.playSfx('sfx_unit_select');
    if (isMobile) setUnitSheetState(1);
  }, [isMobile, matchMode, selectedUnitId, viewerPlayer]);

  const triggerEndTurn = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    setSelectedUnitId(null);
    setTargetingSkill(null);
    setHoveredTile(null, null);
    if (isMobile) setUnitSheetState(0);
    // Drop stale transient banners from the ending turn before new turn-start banners enqueue
    clearTransientBanners();
    dispatchAction({ type: 'END_TURN', player: st.activePlayer });
  }, [clearTransientBanners, dispatchAction, isMobile, matchMode, setHoveredTile, viewerPlayer]);

  const triggerUndoMove = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || !st.pendingUndo || st.pendingUndo.locked) return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    clearTransientBanners();
    setHoveredTile(null, null);
    dispatchAction({ type: 'UNDO_MOVE', player: st.activePlayer });
  }, [clearTransientBanners, dispatchAction, matchMode, setHoveredTile, viewerPlayer]);

  const triggerHyperscale = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    if (st.players[st.activePlayer].proPilotPromptPending) return;
    dispatchAction({ type: 'ACTIVATE_HYPERSCALE', player: st.activePlayer });
  }, [dispatchAction, matchMode, viewerPlayer]);

  const triggerSkillButton = useCallback(
    (actor: UnitInstance, skillId: string) => {
      const st = gameStateRef.current;
      if (!st || !data) return;

      // Toggle preview off when clicking the already-selected skill
      if (targetingSkill?.skillId === skillId && targetingSkill?.actorId === actor.instanceId) {
        setTargetingSkill(null);
        audioEngine.playSfx('sfx_ui_click');
        return;
      }

      const isMyTurn = matchMode === 'hotseat' ? actor.owner === st.activePlayer : st.activePlayer === viewerPlayer && actor.owner === viewerPlayer;
      const preview = buildSkillPreview(st, data, actor, skillId, isMyTurn, viewerPlayer);
      setTargetingSkill(preview);
      audioEngine.playSfx('sfx_unit_select');
      if (isMobile) {
        setActiveDrawer(null);
      }
    },
    [data, isMobile, matchMode, targetingSkill, viewerPlayer]
  );

  const confirmPreviewedSkill = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || !targetingSkill) return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    if (!targetingSkill.canCast) {
      audioEngine.playSfx('sfx_ui_invalid');
      if (targetingSkill.disabledReason) {
        pushToast(targetingSkill.disabledReason, 'warn');
      }
      return;
    }
    if (targetingSkill.skillId === ALPHA_ACTIVE_SUNSET_ID || targetingSkill.targetType === 'sunset_self') {
      const res = dispatchAction({
        type: 'SUNSET_UNIT',
        player: st.activePlayer,
        unitId: targetingSkill.actorId,
      });
      if (res.ok) setTargetingSkill(null);
      return;
    }
    if (targetingSkill.targetType === 'none') {
      const res = dispatchAction({
        type: 'USE_SKILL',
        player: st.activePlayer,
        actorId: targetingSkill.actorId,
        skillId: targetingSkill.skillId,
      });
      if (res.ok) setTargetingSkill(null);
    }
  }, [dispatchAction, matchMode, pushToast, targetingSkill, viewerPlayer]);

  const castFlankSkill = useCallback(
    (flank: FlankIndex) => {
      const st = gameStateRef.current;
      if (!targetingSkill || !targetingSkill.canCast || !st) return;
      if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
      const res = dispatchAction({
        type: 'USE_SKILL',
        player: st.activePlayer,
        actorId: targetingSkill.actorId,
        skillId: targetingSkill.skillId,
        targetFlank: flank,
      });
      if (res.ok) setTargetingSkill(null);
    },
    [dispatchAction, matchMode, targetingSkill, viewerPlayer]
  );

  const resolveProPilotChoice = useCallback(
    (payUnitIds: string[], bulkBuyout = false) => {
      const st = gameStateRef.current;
      if (!st) return;
      if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
      dismissBannersByKind('PROPILOT_ALERT');
      dispatchAction({
        type: 'RESOLVE_PROPILOT',
        player: st.activePlayer,
        payUnitIds,
        bulkBuyout,
      });
    },
    [dismissBannersByKind, dispatchAction, matchMode, viewerPlayer]
  );

  const triggerRevealTwoDrive = useCallback(
    (unitId: string) => {
      const st = gameStateRef.current;
      if (!st) return;
      if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
      dispatchAction({
        type: 'REVEAL_TWODRIVE_UNIT',
        player: st.activePlayer,
        unitId,
      });
    },
    [dispatchAction, matchMode, viewerPlayer]
  );

  const triggerSunsetUnit = useCallback(
    (unitId: string) => {
      const st = gameStateRef.current;
      if (!st) return;
      if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
      dispatchAction({
        type: 'SUNSET_UNIT',
        player: st.activePlayer,
        unitId,
      });
    },
    [dispatchAction, matchMode, viewerPlayer]
  );

  const triggerForfeit = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase === 'FINISHED') return;
    dispatchAction({ type: 'FORFEIT', player: matchMode === 'hotseat' ? st.activePlayer : viewerPlayer });
  }, [dispatchAction, matchMode, viewerPlayer]);

  useEffect(() => {
    const wasBusy = prevOverlayBusyRef.current;
    prevOverlayBusyRef.current = overlayBusy;
    if (
      wasBusy &&
      !overlayBusy &&
      screen === 'match' &&
      gameState?.phase === 'PLAYING' &&
      gameState.activePlayer === 'p2' &&
      matchMode !== 'hotseat' &&
      matchMode !== 'online' &&
      matchMode !== 'ranked_online'
    ) {
      setAiPostOverlayCooldown(true);
      const beatMs = prefs.vignetteSpeed === 'skip' ? 100 : prefs.vignetteSpeed === 'fast' ? 240 : 380;
      const timer = window.setTimeout(() => setAiPostOverlayCooldown(false), beatMs);
      return () => {
        window.clearTimeout(timer);
        setAiPostOverlayCooldown(false);
      };
    }
    setAiPostOverlayCooldown(false);
    return undefined;
  }, [overlayBusy, screen, gameState?.phase, gameState?.activePlayer, matchMode, prefs.vignetteSpeed]);

  // --- Automated AI Turn Loop (vs AI modes) ---
  useEffect(() => {
    if (
      screen !== 'match' ||
      !gameState ||
      !data ||
      gameState.phase !== 'PLAYING' ||
      gameState.winner ||
      matchMode === 'hotseat' ||
      matchMode === 'online' ||
      matchMode === 'ranked_online' ||
      gameState.activePlayer !== 'p2' ||
      overlayBusy ||
      aiPostOverlayCooldown
    ) {
      setAiThinking(false);
      return;
    }

    setAiThinking(true);
    const timer = window.setTimeout(() => {
      const current = gameStateRef.current;
      if (!current || current.phase !== 'PLAYING' || current.activePlayer !== 'p2') {
        setAiThinking(false);
        return;
      }
      const aiAction = getAIController().chooseNextAction(
        current,
        'p2',
        data,
        setupConfig.difficulty
      );
      const res = dispatchAction(aiAction);
      if (!res.ok) {
        // Guarantee forward progress if AI picked an edge-case invalid move
        dispatchAction({ type: 'END_TURN', player: 'p2' });
      }
      setAiThinking(false);
    }, prefs.vignetteSpeed === 'skip' ? 180 : 480);

    return () => {
      window.clearTimeout(timer);
      setAiThinking(false);
    };
  }, [
    screen,
    gameState,
    data,
    matchMode,
    overlayBusy,
    aiPostOverlayCooldown,
    setupConfig.difficulty,
    prefs.vignetteSpeed,
    dispatchAction,
  ]);

  // --- Global Keyboard Shortcuts (mounted once via ref for SN-21, unified anyModalOpen + top-down Escape for UX-06) ---
  const keydownStateRef = useRef({
    hasEnteredExchange,
    activeClash,
    activeCutIn,
    activeBanner,
    helpOpen,
    accountModalOpen,
    rankingsModalOpen,
    rankedPlaylistModalTrack,
    setupModalOpen,
    onlineModalOpen,
    activeDrawer,
    targetingSkill,
    selectedUnitId,
    privacyCurtainOpen,
    overlayBusy,
    aiPostOverlayCooldown,
    screen,
    isMobile,
    matchMode,
    viewerPlayer,
    dismissClash,
    dismissCutIn,
    toggleMute,
    setCameraPreset,
    openDrawer,
    triggerUndoMove,
    cycleNextReadyUnit,
    triggerEndTurn,
  });
  keydownStateRef.current = {
    hasEnteredExchange,
    activeClash,
    activeCutIn,
    activeBanner,
    helpOpen,
    accountModalOpen,
    rankingsModalOpen,
    rankedPlaylistModalTrack,
    setupModalOpen,
    onlineModalOpen,
    activeDrawer,
    targetingSkill,
    selectedUnitId,
    privacyCurtainOpen,
    overlayBusy,
    aiPostOverlayCooldown,
    screen,
    isMobile,
    matchMode,
    viewerPlayer,
    dismissClash,
    dismissCutIn,
    toggleMute,
    setCameraPreset,
    openDrawer,
    triggerUndoMove,
    cycleNextReadyUnit,
    triggerEndTurn,
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = keydownStateRef.current;
      if (!s.hasEnteredExchange) return;
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      const anyModalOpen = Boolean(
        s.helpOpen ||
          s.accountModalOpen ||
          s.rankingsModalOpen ||
          s.rankedPlaylistModalTrack !== null ||
          s.setupModalOpen ||
          s.onlineModalOpen ||
          s.activeDrawer ||
          s.privacyCurtainOpen
      );

      if (e.key === 'Escape') {
        if (s.activeClash) {
          s.dismissClash();
          return;
        }
        if (s.activeCutIn) {
          s.dismissCutIn();
          return;
        }
        if (s.helpOpen) {
          setHelpOpen(false);
          return;
        }
        if (s.accountModalOpen) {
          // AccountModal may own an inner confirmation dialog; let modal handler stopPropagation if needed
          if (!e.defaultPrevented) setAccountModalOpen(false);
          return;
        }
        if (s.rankingsModalOpen) {
          setRankingsModalOpen(false);
          return;
        }
        if (s.rankedPlaylistModalTrack !== null) {
          setRankedPlaylistModalTrack(null);
          setRankedPlaylistFeaturedMapId(null);
          setRankedPlaylistFeaturedMapIds([]);
          return;
        }
        if (s.setupModalOpen) {
          setSetupModalOpen(false);
          return;
        }
        if (s.onlineModalOpen) {
          setOnlineModalOpen(false);
          return;
        }
        if (s.activeDrawer) {
          activeDrawerRef.current = null;
          setActiveDrawer(null);
          return;
        }
        if (s.targetingSkill) {
          setTargetingSkill(null);
          return;
        }
        if (s.selectedUnitId) {
          setSelectedUnitId(null);
          setUnitSheetState(0);
          return;
        }
        return;
      }

      if (inInput || e.repeat) return;

      if (e.key === '?') {
        if (!anyModalOpen || s.helpOpen) {
          e.preventDefault();
          setHelpOpen((p) => !p);
        }
        return;
      }

      if (anyModalOpen) return;

      if (e.key === 'm' || e.key === 'M') {
        s.toggleMute();
        return;
      }

      if (s.screen !== 'match') return;

      if (e.key === '1') {
        s.setCameraPreset('top_down');
      } else if (e.key === '2') {
        s.setCameraPreset('orbit_2_5d');
      } else if (e.key === '3') {
        s.setCameraPreset('eye_level');
      } else if (e.key === 'l' || e.key === 'L') {
        if (s.isMobile) {
          s.openDrawer('legend');
        } else {
          setRightRailOpen(true);
          setRightRailTab((prev) => (prev === 'legend' ? 'log' : 'legend'));
        }
      } else if (e.key === 'g' || e.key === 'G') {
        if (s.isMobile) s.openDrawer('goddess');
        else if (gameStateRef.current) {
          const targetPlayer =
            s.matchMode === 'hotseat' ? gameStateRef.current.activePlayer : s.viewerPlayer;
          const g = findPlayerGoddess(gameStateRef.current, targetPlayer);
          if (g) setSelectedUnitId(g.instanceId);
        }
      } else if (e.key === 'u' || e.key === 'U') {
        s.triggerUndoMove();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        s.cycleNextReadyUnit();
      } else if (e.key === ' ' || e.key === 'e' || e.key === 'E') {
        const curSt = gameStateRef.current;
        const hasProPilot = Boolean(
          curSt && curSt.players[curSt.activePlayer]?.proPilotPromptPending
        );
        if (
          !s.targetingSkill &&
          !hasProPilot &&
          !s.overlayBusy &&
          !s.aiPostOverlayCooldown &&
          s.activeBanner?.kind !== 'VICTORY' &&
          s.activeBanner?.kind !== 'DEFEAT'
        ) {
          e.preventDefault();
          s.triggerEndTurn();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const advanceTutorial = useCallback(() => {
    audioEngine.playSfx('sfx_tutorial_step');
    setTutorialStep((prev) => {
      if (prev === null) return null;
      return prev + 1 < TUTORIAL_STEPS.length ? prev + 1 : null;
    });
  }, []);

  const prevTutorial = useCallback(() => {
    setTutorialStep((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
  }, []);

  const skipTutorial = useCallback(() => {
    setTutorialStep(null);
  }, []);

  const dismissPrivacyCurtain = useCallback(() => {
    setPrivacyCurtainOpen(false);
  }, []);

  const value = useMemo<GameStoreValue>(
    () => ({
      ready,
      loadError,
      data,
      mapThemes,
      spriteIndex,
      marketFeed,
      mapsById,
      ensureMapLoaded,
      hasEnteredExchange,
      enterExchange,
      screen,
      setScreen,
      setupModalOpen,
      setSetupModalOpen,
      onlineModalOpen,
      setOnlineModalOpen,
      rankingsModalOpen,
      setRankingsModalOpen,
      rankedPlaylistModalTrack,
      rankedPlaylistFeaturedMapId,
      rankedPlaylistFeaturedMapIds,
      openRankedPlaylist,
      clearRankedPlaylistFeaturedMap,
      closeRankedPlaylist,
      accountModalOpen,
      setAccountModalOpen,
      rankingConfig,
      rankState,
      paperRankBadge,
      tradingRankBadge,
      lastMatchRankSummary,
      activeRankedMatchMeta,
      activeSeasonalEvent,
      authUser,
      authLoading,
      authError,
      authPopupFallbackUrl,
      traderHandle,
      needsHandleSetup,
      handleLocked,
      careerStats,
      leaderboardPaper,
      leaderboardTrading,
      leaderboardLoading,
      leaderboardError,
      signInWithGoogle,
      signOutUser,
      saveTraderHandle,
      refreshLeaderboards,
      savedArmies,
      refreshSavedArmies,
      syncSavedArmiesNow,
      rankedQueueState,
      startRankedOnlineQueue,
      cancelRankedOnlineQueue,
      helpOpen,
      setHelpOpen,
      activeDrawer,
      openDrawer,
      closeAllDrawers,
      prefs,
      updatePrefs,
      resetPrefsToDefaults,
      cycleUiMode,
      isMobile,
      isLandscape,
      viewportSize,
      audioMuted,
      toggleMute,
      setupConfig,
      setSetupConfig,
      startMatch,
      startQuickSkirmish,
      startRankedSkirmish,
      startTutorialMatch,
      startDailyChallenge,
      leaveMatchToTitle,
      matchMode,
      gameState,
      parsedMap,
      viewerPlayer,
      activeReplayToView,
      setActiveReplayToView,
      currentReplayLog,
      cameraPreset,
      setCameraPreset,
      selectedUnitId,
      setSelectedUnitId,
      hoveredTile,
      hoveredScreenPos,
      setHoveredTile,
      pendingDeployUnitId,
      setPendingDeployUnitId,
      targetingSkill,
      setTargetingSkill,
      demolishMode,
      toggleDemolishMode,
      unitSheetState,
      setUnitSheetState,
      unitDockCollapsed,
      setUnitDockCollapsed,
      rightRailOpen,
      setRightRailOpen,
      rightRailTab,
      setRightRailTab,
      privacyCurtainOpen,
      dismissPrivacyCurtain,
      aiThinking,
      reachableMoves,
      attackableTargetIds,
      attackableTiles,
      demolishableTargets,
      demolishableTiles,
      skillTargetTiles,
      deployZones,
      activeForecast,
      hoveredDemolishForecast,
      boardEvents,
      dispatchAction,
      handleTileClick,
      handleUnitClick,
      submitBlindGoddessPick,
      submitArmyDraft,
      autoDeployCurrentPlayer,
      confirmDeployment,
      cycleNextReadyUnit,
      triggerEndTurn,
      triggerUndoMove,
      triggerHyperscale,
      triggerSkillButton,
      confirmPreviewedSkill,
      castFlankSkill,
      resolveProPilotChoice,
      triggerRevealTwoDrive,
      triggerSunsetUnit,
      triggerForfeit,
      activeClash,
      dismissClash,
      activeCutIn,
      dismissCutIn,
      activeBanner,
      dismissBanner,
      tutorialStep,
      advanceTutorial,
      prevTutorial,
      skipTutorial,
      hotseatDraftPlayer,
      setHotseatDraftPlayer,
      onlineRoomCode,
      setOnlineRoomCode,
      toasts,
      pushToast,
    }),
    [
      ready,
      loadError,
      data,
      mapThemes,
      spriteIndex,
      marketFeed,
      mapsById,
      ensureMapLoaded,
      hasEnteredExchange,
      enterExchange,
      screen,
      setupModalOpen,
      onlineModalOpen,
      rankingsModalOpen,
      rankedPlaylistModalTrack,
      rankedPlaylistFeaturedMapId,
      rankedPlaylistFeaturedMapIds,
      openRankedPlaylist,
      clearRankedPlaylistFeaturedMap,
      closeRankedPlaylist,
      accountModalOpen,
      rankingConfig,
      rankState,
      paperRankBadge,
      tradingRankBadge,
      lastMatchRankSummary,
      activeRankedMatchMeta,
      activeSeasonalEvent,
      authUser,
      authLoading,
      authError,
      authPopupFallbackUrl,
      traderHandle,
      needsHandleSetup,
      handleLocked,
      careerStats,
      leaderboardPaper,
      leaderboardTrading,
      leaderboardLoading,
      leaderboardError,
      signInWithGoogle,
      signOutUser,
      saveTraderHandle,
      refreshLeaderboards,
      savedArmies,
      refreshSavedArmies,
      syncSavedArmiesNow,
      rankedQueueState,
      startRankedOnlineQueue,
      cancelRankedOnlineQueue,
      helpOpen,
      activeDrawer,
      openDrawer,
      closeAllDrawers,
      prefs,
      updatePrefs,
      resetPrefsToDefaults,
      cycleUiMode,
      isMobile,
      isLandscape,
      viewportSize,
      audioMuted,
      toggleMute,
      setupConfig,
      setSetupConfig,
      startMatch,
      startQuickSkirmish,
      startRankedSkirmish,
      startTutorialMatch,
      startDailyChallenge,
      leaveMatchToTitle,
      matchMode,
      gameState,
      parsedMap,
      viewerPlayer,
      activeReplayToView,
      currentReplayLog,
      cameraPreset,
      setCameraPreset,
      selectedUnitId,
      hoveredTile,
      hoveredScreenPos,
      setHoveredTile,
      pendingDeployUnitId,
      targetingSkill,
      demolishMode,
      toggleDemolishMode,
      unitSheetState,
      unitDockCollapsed,
      rightRailOpen,
      rightRailTab,
      privacyCurtainOpen,
      dismissPrivacyCurtain,
      aiThinking,
      reachableMoves,
      attackableTargetIds,
      attackableTiles,
      demolishableTargets,
      demolishableTiles,
      skillTargetTiles,
      deployZones,
      activeForecast,
      hoveredDemolishForecast,
      boardEvents,
      dispatchAction,
      handleTileClick,
      handleUnitClick,
      submitBlindGoddessPick,
      submitArmyDraft,
      autoDeployCurrentPlayer,
      confirmDeployment,
      cycleNextReadyUnit,
      triggerEndTurn,
      triggerUndoMove,
      triggerHyperscale,
      triggerSkillButton,
      confirmPreviewedSkill,
      castFlankSkill,
      resolveProPilotChoice,
      triggerRevealTwoDrive,
      triggerSunsetUnit,
      triggerForfeit,
      activeClash,
      dismissClash,
      activeCutIn,
      dismissCutIn,
      activeBanner,
      dismissBanner,
      tutorialStep,
      advanceTutorial,
      prevTutorial,
      skipTutorial,
      hotseatDraftPlayer,
      onlineRoomCode,
      toasts,
      pushToast,
    ]
  );

  return React.createElement(GameStoreContext.Provider, { value }, children);
};

export { FACTION_LIST };
