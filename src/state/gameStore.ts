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
import { audioEngine } from '../audio/AudioEngine';
import {
  FACTION_LIST,
  applyAction,
  assetUrl,
  computeStateHash,
  createInitialState,
  encodeActionPacket,
  findPlayerGoddess,
  forecastCombat,
  getAttackableTargets,
  getLegalMoves,
  isUnitVisibleToPlayer,
  loadCanonicalData,
  loadMap,
  loadMarketState,
  packetToHex,
  parseMapGrid,
} from '../core';
import type {
  Action,
  BattleEvent,
  CanonicalGameData,
  CombatForecast,
  FlankIndex,
  GameState,
  GridPos,
  MapDef,
  MarketFeedResult,
  MatchTierId,
  ParsedMap,
  PlayerId,
  ReplayActionEntry,
  ReplayLog,
  SpriteIndex,
  UnitInstance,
  VixRegime,
} from '../core';
import type { CameraPreset, DayNightMode, MapThemesFile } from '../render/types';
import type {
  BattleClashData,
  EventBannerData,
  HyperscaleCutInData,
  VignetteSpeed,
} from '../ui/battle/types';
import { createDailyChallenge, recordDailyChallengeWin } from '../ai';
import type { DailyChallenge } from '../ai';
import { parseRoomCodeFromUrl } from '../net';
import { getAIController } from './aiBridge';
import type { AIDifficulty } from './aiBridge';
import { getPresetFor } from './presets';
import { saveReplayToHistory } from './replayStore';
import { TUTORIAL_STEPS } from './tutorialSteps';
import { FACTION_META, resolveSpritePath } from '../ui/uiIcons';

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
  | 'draft'
  | 'online'
  | 'daily'
  | 'hotseat'
  | 'tutorial';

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

export interface TargetingSkillState {
  actorId: string;
  skillId: string;
  skillName: string;
  targetType: 'none' | 'unit_ally' | 'unit_enemy' | 'unit_any' | 'flank' | 'tile';
  hypeCost: number;
  selectedTargets?: string[];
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
  screen: AppScreen;
  setScreen: (s: AppScreen) => void;
  setupModalOpen: boolean;
  setSetupModalOpen: (open: boolean) => void;
  onlineModalOpen: boolean;
  setOnlineModalOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  activeDrawer: ActiveDrawer;
  openDrawer: (drawer: ActiveDrawer) => void;
  closeAllDrawers: () => void;

  // Responsive & QA prefs
  prefs: UiPrefs;
  updatePrefs: (patch: Partial<UiPrefs>) => void;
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
  startMatch: (override?: Partial<MatchSetupConfig>) => Promise<void>;
  startQuickSkirmish: () => Promise<void>;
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
  deployZones: GridPos[];
  activeForecast: CombatForecast | null;
  boardEvent: BoardVisualEvent | null;

  // Actions
  dispatchAction: (action: Action) => { ok: boolean; error?: string };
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
  triggerSkillButton: (actor: UnitInstance, skillId: string, skillName: string, hypeCost: number) => void;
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

function inferSkillTargetType(skillId: string): TargetingSkillState['targetType'] {
  switch (skillId) {
    case 'APP-SKL-2': // Product Launch (1 wounded ally)
    case 'APP-EXC-1-ACT': // ApplaCare+
    case 'APP-EXC-2-ACT': // Premium Only
    case 'MIC-EXC-1-ACT': // TwoDrive
    case 'ALP-EXC-1-ACT': // Don't Be Evil
    case 'MET-EXC-1-ACT': // Metaverse Pivot
    case 'NIV-EXC-1-ACT': // Stock Buyback (1 ally)
      return 'unit_ally';
    case 'MIC-SKL-2': // Acquisition Binge (<=50% enemy squad)
    case 'ALP-SKL-3': // Page Two Banishment (1 enemy squad)
    case 'ALP-EXC-2-ACT': // Antitrust Lawsuit
    case 'MET-EXC-2-ACT': // Shadowban
      return 'unit_enemy';
    case 'APP-SKL-3': // One More Thing (target flank)
    case 'MIC-SKL-3': // Hostile Takeover (target flank)
    case 'ALP-SKL-2': // Moonshot (+2 CP target flank)
    case 'MET-SKL-2': // Doomscroll (target flank)
    case 'MET-SKL-3': // Metaverse Meltdown (target flank)
    case 'NIV-SKL-2': // Gold Rush (target flank)
    case 'NIV-SKL-3': // Blackwell Overdrive (target flank)
    case 'MIC-EXC-2-ACT': // HypePass+ (no target needed or player)
      return skillId === 'MIC-EXC-2-ACT' ? 'none' : 'flank';
    case 'MET-SIG-ACT': // Personal Assistants (spawn adjacent tile)
      return 'tile';
    default:
      return 'none';
  }
}

export const GameStoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<CanonicalGameData | null>(null);
  const [mapThemes, setMapThemes] = useState<MapThemesFile | null>(null);
  const [spriteIndex, setSpriteIndex] = useState<SpriteIndex | null>(null);
  const [marketFeed, setMarketFeed] = useState<MarketFeedResult | null>(null);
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

  const [screen, setScreen] = useState<AppScreen>('title');
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [onlineModalOpen, setOnlineModalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);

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
  const [unitSheetState, setUnitSheetState] = useState<0 | 1 | 2>(0);
  const [unitDockCollapsed, setUnitDockCollapsed] = useState(false);
  const [rightRailOpen, setRightRailOpen] = useState(true);
  const [rightRailTab, setRightRailTab] = useState<'log' | 'legend'>('log');
  const [privacyCurtainOpen, setPrivacyCurtainOpen] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);

  const [activeClash, setActiveClash] = useState<BattleClashData | null>(null);
  const [activeCutIn, setActiveCutIn] = useState<HyperscaleCutInData | null>(null);
  const [activeBanner, setActiveBanner] = useState<EventBannerData | null>(null);
  const [boardEvent, setBoardEvent] = useState<BoardVisualEvent | null>(null);
  const boardEventSeqRef = useRef(1);

  const [tutorialStep, setTutorialStep] = useState<number | null>(null);
  const [onlineRoomCode, setOnlineRoomCode] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(1);
  const dailyChallengeRef = useRef<DailyChallenge | null>(null);

  const gameStateRef = useRef<GameState | null>(null);
  gameStateRef.current = gameState;

  const pushToast = useCallback((text: string, kind: ToastItem['kind'] = 'info') => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2900);
  }, []);

  // --- Bootstrap Canonical Data, Map Themes, Sprite Index, Market Feed & Audio ---
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [canonical, themesRes, spritesRes, market] = await Promise.all([
          loadCanonicalData(),
          fetch(assetUrl('data/map_themes.json')).then((r) => {
            if (!r.ok) throw new Error(`map_themes.json HTTP ${r.status}`);
            return r.json() as Promise<MapThemesFile>;
          }),
          fetch(assetUrl('data/sprite_index.json')).then((r) => {
            if (!r.ok) throw new Error(`sprite_index.json HTTP ${r.status}`);
            return r.json() as Promise<SpriteIndex>;
          }),
          loadMarketState(),
        ]);

        if (!alive) return;
        setData(canonical);
        setMapThemes(themesRes);
        setSpriteIndex(spritesRes);
        setMarketFeed(market);

        // Preload default map def
        const defaultMap = await loadMap('medium_ipo_trading_floor').catch(() => null);
        if (alive && defaultMap) {
          setMapsById((prev) => ({ ...prev, [defaultMap.map_id]: defaultMap }));
        }

        void audioEngine.init().then(() => {
          void audioEngine.playMusic('mus_title_lobby', { fadeMs: 600 });
        });

        // Parse shareable ?room=WXYZ query parameter (subpath & alphabet safe)
        if (typeof window !== 'undefined') {
          const room = parseRoomCodeFromUrl();
          if (room) {
            setOnlineRoomCode(room);
            setOnlineModalOpen(true);
          }
        }

        setReady(true);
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

  // Mutually exclusive drawers
  const openDrawer = useCallback((drawer: ActiveDrawer) => {
    setActiveDrawer((prev) => {
      const next = prev === drawer ? null : drawer;
      if (next !== null) {
        audioEngine.playSfx('sfx_ui_drawer_open');
        setUnitSheetState(0);
      } else {
        audioEngine.playSfx('sfx_ui_drawer_close');
      }
      return next;
    });
  }, []);

  const closeAllDrawers = useCallback(() => {
    setActiveDrawer(null);
    setHelpOpen(false);
  }, []);

  const ensureMapLoaded = useCallback(
    async (mapId: string): Promise<MapDef | null> => {
      if (mapsById[mapId]) return mapsById[mapId];
      try {
        const loaded = await loadMap(mapId);
        setMapsById((prev) => ({ ...prev, [mapId]: loaded }));
        return loaded;
      } catch {
        return null;
      }
    },
    [mapsById]
  );

  const setSetupConfig = useCallback((patch: Partial<MatchSetupConfig>) => {
    setSetupConfigState((prev) => ({ ...prev, ...patch }));
  }, []);

  const setHoveredTile = useCallback(
    (pos: GridPos | null, screenPos?: { x: number; y: number } | null) => {
      setHoveredTileState(pos);
      setHoveredScreenPos(screenPos ?? null);
    },
    []
  );

  const emitBoardEvent = useCallback((evt: Omit<BoardVisualEvent, 'seq'>) => {
    setBoardEvent({ ...evt, seq: boardEventSeqRef.current++ });
  }, []);

  // --- Process Battle Events for Theater Overlays & Audio ---
  const processEvents = useCallback(
    (prevState: GameState, nextState: GameState, events: BattleEvent[], action: Action) => {
      if (!data) return;

      const theme = mapThemes?.maps[nextState.mapId] ?? null;
      const isNight =
        prefs.dayNightMode === 'night'
          ? true
          : prefs.dayNightMode === 'day'
            ? false
            : nextState.rules.fogOfWarActive;

      // 1. Handle combat vignette
      if (action.type === 'ATTACK') {
        const atkUnit = prevState.units[action.attackerId];
        const defUnit = prevState.units[action.targetId];
        const dmgEvt = events.find((e) => e.type === 'DAMAGE' || e.type === 'ATTACK_MISS');
        if (atkUnit && defUnit && dmgEvt) {
          const isHit = dmgEvt.type === 'DAMAGE';
          const isCrit = Boolean(dmgEvt.isCrit);
          const damage = isHit ? (dmgEvt.value ?? 0) : 0;
          const nextDef = nextState.units[action.targetId];
          const hpAfter = nextDef ? Math.max(0, nextDef.hp) : 0;
          const tileType = nextState.tiles[defUnit.y]?.[defUnit.x] ?? 'plain';
          const tileDef = data.tileDefsByType[tileType];
          const fc = forecastCombat(prevState, atkUnit.instanceId, defUnit.instanceId);

          emitBoardEvent({
            kind: 'attack',
            from: { x: atkUnit.x, y: atkUnit.y },
            to: { x: defUnit.x, y: defUnit.y },
            isCrit,
            isMissile: atkUnit.unitClass === 'Long Distance' || atkUnit.unitClass === 'Siege',
          });

          emitBoardEvent({
            kind: 'popup',
            to: { x: defUnit.x, y: defUnit.y },
            text: isHit ? (isCrit ? `CRIT -${damage}!` : `-${damage}`) : 'MISS',
            color: isHit ? (isCrit ? '#fde047' : '#ff4d6a') : '#9eb0c9',
          });

          if (prefs.vignetteSpeed !== 'skip' && matchMode !== 'hotseat') {
            setActiveClash({
              attacker: {
                id: atkUnit.instanceId,
                defId: atkUnit.defId,
                name: atkUnit.name,
                owner: atkUnit.owner,
                faction: atkUnit.faction,
                unitClass: atkUnit.unitClass,
                idleSprite: resolveSpritePath(spriteIndex, atkUnit.defId, atkUnit.isHyperscale ? 'hyperscaleIdle' : 'idle') ?? '',
                attackSprite: resolveSpritePath(spriteIndex, atkUnit.defId, atkUnit.isHyperscale ? 'hyperscaleAttack' : 'attack'),
                isHyperscale: atkUnit.isHyperscale,
                hpBefore: atkUnit.hp,
                hpAfter: atkUnit.hp,
                maxHp: atkUnit.maxHp,
                baseModels: atkUnit.baseModels,
                atk: atkUnit.atk,
                def: atkUnit.def,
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
                idleSprite: resolveSpritePath(spriteIndex, defUnit.defId, defUnit.isHyperscale ? 'hyperscaleIdle' : 'idle') ?? '',
                reactionSprite: resolveSpritePath(spriteIndex, defUnit.defId, 'reaction'),
                isHyperscale: defUnit.isHyperscale,
                hpBefore: defUnit.hp,
                hpAfter,
                maxHp: defUnit.maxHp,
                baseModels: defUnit.baseModels,
                atk: defUnit.atk,
                def: defUnit.def,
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
              isLethal: hpAfter <= 0,
              distance: fc.distance,
              terrainType: tileType,
              terrainName: tileDef?.in_world_name ?? tileType,
              terrainDefBonus: fc.terrainDefBonus,
              mapId: nextState.mapId,
              mapBackdrop: theme ? (isNight ? theme.nightBackdrop : theme.dayBackdrop) : undefined,
              isNight,
              closingBellActive: nextState.closingBellActive,
              modifiers: fc.modifiers,
            });
          } else {
            audioEngine.playSfx(
              isHit ? (isCrit ? 'sfx_hit_crit' : 'sfx_atk_melee') : 'sfx_hit_miss'
            );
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
        } else if (evt.type === 'FOW_REVEAL') {
          audioEngine.playSfx('sfx_fow_reveal');
        } else if (evt.type === 'MONOPOLY_TICK') {
          audioEngine.playSfx('sfx_monopoly_tick');
          setActiveBanner({
            kind: 'MONOPOLY_COUNTDOWN',
            title: `MARKET MONOPOLY · TURN ${evt.value ?? 1} / 3`,
            subtitle: evt.message,
            owner: evt.player,
            monopolyStep: Math.max(1, Math.min(3, Math.round(evt.value ?? 1))) as 1 | 2 | 3,
          });
        } else if (evt.type === 'MONOPOLY_RESET') {
          setActiveBanner({
            kind: 'MONOPOLY_BROKEN',
            title: 'MONOPOLY BROKEN',
            subtitle: evt.message,
          });
        } else if (evt.type === 'HYPERSCALE_TRANSFORM') {
          const g = nextState.units[evt.actorId ?? ''];
          if (g && prefs.vignetteSpeed !== 'skip') {
            const meta = FACTION_META[g.faction];
            setActiveCutIn({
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
              humanSprite: spriteIndex?.sprites[g.defId]?.idle ?? undefined,
              hyperSprite: spriteIndex?.sprites[g.defId]?.hyperscaleIdle ?? undefined,
            });
          } else {
            audioEngine.playSfx('sfx_hyperscale_transform');
          }
        } else if (evt.type === 'HYPERSCALE_REVERT') {
          audioEngine.playSfx('sfx_hyperscale_revert');
          pushToast(evt.message, 'warn');
        } else if (evt.type === 'SKILL_CAST' && evt.skillId) {
          const isUlt = evt.skillId.endsWith('-SKL-3');
          const actor = evt.actorId ? nextState.units[evt.actorId] : null;
          if (isUlt && actor && prefs.vignetteSpeed !== 'skip') {
            const meta = FACTION_META[actor.faction];
            setActiveCutIn({
              mode: 'ultimate',
              faction: actor.faction,
              ticker: meta.ticker,
              owner: actor.owner,
              actorName: actor.name,
              actorDefId: actor.defId,
              title: meta.ultimate.toUpperCase(),
              subtitle: evt.message,
              skillId: evt.skillId,
              cutinSprite: spriteIndex?.sprites[actor.defId]?.hyperscaleCutin ?? undefined,
              hyperSprite: spriteIndex?.sprites[actor.defId]?.hyperscaleIdle ?? undefined,
            });
          } else if (evt.skillId.endsWith('-EXC-1-ACT') || evt.skillId.endsWith('-EXC-2-ACT') || evt.skillId.endsWith('-SIG-ACT')) {
            audioEngine.playSfx('sfx_skill_buff_heal');
            if (actor) {
              pushToast(`${actor.name}: ${evt.message}`, 'bull');
            }
          } else {
            audioEngine.playSfx('sfx_skill_buff_heal');
          }
        } else if (evt.type === 'CLOSING_BELL_START') {
          audioEngine.playSfx('sfx_closing_bell_ring');
          void audioEngine.playMapMusic(nextState.mapId, nextState.rules.fogOfWarActive, true);
          setActiveBanner({
            kind: 'CLOSING_BELL',
            title: 'CLOSING BELL · 4 ROUNDS LEFT',
            subtitle: '+1 ATK · +4% CRIT · ALL HEALING DISABLED',
          });
        } else if (evt.type === 'SUNSET') {
          audioEngine.playSfx('sfx_sunset_sacrifice');
        } else if (evt.type === 'PROPILOT_PROMPT') {
          setActiveBanner({
            kind: 'PROPILOT_ALERT',
            title: 'PROPILOT DISRUPTION',
            subtitle: evt.message,
            owner: evt.player,
          });
        } else if (evt.type === 'TURN_START' && nextState.phase === 'PLAYING') {
          audioEngine.playSfx(
            evt.player === viewerPlayer ? 'sfx_turn_start' : 'sfx_enemy_turn_start'
          );
          if (evt.turn > 1 && !nextState.winner) {
            setActiveBanner({
              kind: 'TURN_START',
              title: `${evt.player === 'p1' ? '▲ P1' : '▼ P2'} TURN · ROUND ${String(nextState.round).padStart(2, '0')}`,
              subtitle: `Active Command`,
              owner: evt.player,
            });
          }
        } else if (evt.type === 'MATCH_END' && nextState.winner) {
          const viewerWon = nextState.winner.winner === viewerPlayer;
          void audioEngine.playMusic(viewerWon ? 'mus_victory_fanfare' : 'mus_defeat_sting', {
            loop: false,
            fadeMs: 300,
          });
          setActiveBanner({
            kind: viewerWon || matchMode === 'hotseat' ? 'VICTORY' : 'DEFEAT',
            title:
              matchMode === 'hotseat'
                ? `${nextState.winner.winner === 'p1' ? '▲ PLAYER 1' : '▼ PLAYER 2'} VICTORY`
                : viewerWon
                  ? 'VICTORY — HOSTILE TAKEOVER'
                  : 'DEFEAT — DELISTED',
            subtitle: `${nextState.winner.reason.replace(/_/g, ' ')} · ${nextState.winner.detail}`,
            owner: nextState.winner.winner,
          });
        }
      }
    },
    [data, mapThemes, matchMode, prefs.dayNightMode, prefs.vignetteSpeed, pushToast, spriteIndex, viewerPlayer]
  );

  // --- Central Action Dispatcher ---
  const dispatchAction = useCallback(
    (action: Action): { ok: boolean; error?: string } => {
      const prev = gameStateRef.current;
      if (!prev || !data) return { ok: false, error: 'No active match' };

      const res = applyAction(prev, action, data);
      if (!res.ok) {
        audioEngine.playSfx('sfx_ui_invalid');
        pushToast(res.message, 'error');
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

      const entry: ReplayActionEntry = {
        seq: res.state.actionSeq,
        player: actorPlayer,
        action,
        packetHex,
        stateHashAfter: res.state.stateHash || computeStateHash(res.state),
        turn: res.state.turnNumber,
        round: res.state.round,
      };
      replayActionsRef.current = [...replayActionsRef.current, entry];

      const replaySnapshot: ReplayLog = {
        schemaVersion: '1.0.0',
        matchId: res.state.matchId,
        matchSeed: res.state.matchSeed,
        rules: res.state.rules,
        lockedMarketState: res.state.lockedMarketState,
        createdAtIso: res.state.lockedMarketState.updated_at_iso,
        actions: replayActionsRef.current,
        finalStateHash: res.state.stateHash,
        winner: res.state.winner,
      };
      setCurrentReplayLog(replaySnapshot);
      if (res.state.phase === 'FINISHED') {
        saveReplayToHistory(replaySnapshot);
        if (matchMode === 'daily' && res.state.winner?.winner === 'p1') {
          const st = recordDailyChallengeWin(res.state.lockedMarketState.market_date);
          pushToast(
            `Daily Challenge cleared! Streak: ${st.currentStreak} (Best: ${st.bestStreak})`,
            'bull'
          );
        }
      }

      // Sync phase transitions
      if (prev.phase !== 'DEPLOY' && res.state.phase === 'DEPLOY') {
        setScreen('match');
        const firstUnplaced = Object.values(res.state.units).find(
          (u) => u.owner === (matchMode === 'hotseat' ? 'p1' : viewerPlayer)
        );
        setPendingDeployUnitId(firstUnplaced?.instanceId ?? null);
        void audioEngine.playMapMusic(res.state.mapId, res.state.rules.fogOfWarActive, false);
        pushToast('Deploy units onto your highlighted home rows!', 'bull');
      }

      if (prev.phase === 'DEPLOY' && res.state.phase === 'PLAYING') {
        setPendingDeployUnitId(null);
        audioEngine.playSfx('sfx_opening_bell_ring');
        setActiveBanner({
          kind: 'OPENING_BELL',
          title: 'OPENING BELL',
          subtitle: res.state.rules.fogOfWarActive
            ? 'AFTER-HOURS — FORECAST OF WAR ACTIVE'
            : 'MARKET OPEN — FULL VISIBILITY',
        });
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
        setPrivacyCurtainOpen(true);
      }

      processEvents(prev, res.state, res.events, action);
      return { ok: true };
    },
    [data, matchMode, processEvents, pushToast, viewerPlayer]
  );

  // --- Start Match Helper ---
  const startMatch = useCallback(
    async (override?: Partial<MatchSetupConfig>) => {
      if (!data) return;
      const merged: MatchSetupConfig = { ...setupConfig, ...override };
      const feedSnapshot =
        marketFeed?.state ??
        (await loadMarketState()).state;

      let cfg: MatchSetupConfig = merged;
      let seed =
        ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1;
      let activeChallenge: DailyChallenge | null = null;

      if (merged.mode === 'daily') {
        activeChallenge = createDailyChallenge(feedSnapshot, data);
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
      }
      dailyChallengeRef.current = activeChallenge;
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
          isRanked: cfg.mode === 'online',
          allowUndoMove: true,
        },
      });

      const parsed = parseMapGrid(mapDef, {
        enableV11Terrain: cfg.enableV11Terrain,
        enableVixHazards: cfg.enableVixHazards,
        vixRegime: prefs.vixRegimeOverride ?? feedSnapshot.vix.regime,
      });

      replayActionsRef.current = [];
      setMatchMode(cfg.mode);
      setGameState(initial);
      gameStateRef.current = initial;
      setParsedMap(parsed);
      setViewerPlayer('p1');
      setHotseatDraftPlayer('p1');
      setSelectedUnitId(null);
      setHoveredTileState(null);
      setTargetingSkill(null);
      setUnitSheetState(0);
      setActiveDrawer(null);
      setSetupModalOpen(false);
      setOnlineModalOpen(false);
      setActiveClash(null);
      setActiveCutIn(null);
      setActiveBanner(null);
      setPrivacyCurtainOpen(false);
      setTutorialStep(cfg.mode === 'tutorial' ? 0 : null);
      setScreen('draft');
      audioEngine.playSfx('sfx_ui_confirm');
      if (activeChallenge) {
        pushToast(`${activeChallenge.title} — ${activeChallenge.modifierFlavor}`, 'bull');
      }
    },
    [data, ensureMapLoaded, marketFeed, prefs.vixRegimeOverride, pushToast, setupConfig]
  );

  const startQuickSkirmish = useCallback(async () => {
    setSetupConfigState((prev) => ({ ...prev, mode: 'skirmish' }));
    setSetupModalOpen(true);
  }, []);

  const startDailyChallenge = useCallback(async () => {
    await startMatch({ mode: 'daily' });
  }, [startMatch]);

  const startTutorialMatch = useCallback(async () => {
    if (!data) return;
    const mapDef = await ensureMapLoaded('small_silicon_strip');
    if (!mapDef) return;
    const feedSnapshot = marketFeed?.state ?? (await loadMarketState()).state;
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
    setMatchMode('tutorial');
    setSetupConfigState((prev) => ({ ...prev, mode: 'tutorial', tier: 'small', mapId: 'small_silicon_strip' }));
    setGameState(initial);
    gameStateRef.current = initial;
    setParsedMap(parsed);
    setViewerPlayer('p1');
    setTutorialStep(0);
    setSelectedUnitId(null);
    setTargetingSkill(null);
    setActiveDrawer(null);
    setScreen('match');

    // Fast-track Appla vs Micro $24 preset and deploy automatically
    const ai = getAIController();
    const p1G = data.goddessesByFaction.Appla.id;
    const p2G = data.goddessesByFaction.Micro.id;
    let st = applyAction(initial, { type: 'PICK_GODDESS', player: 'p1', goddessId: p1G }, data).state;
    st = applyAction(st, { type: 'PICK_GODDESS', player: 'p2', goddessId: p2G }, data).state;
    st = applyAction(st, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: getPresetFor('Appla', 'small').unitIds }, data).state;
    st = applyAction(st, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: getPresetFor('Micro', 'small').unitIds }, data).state;
    for (const p of ai.deployUnits(st, 'p1', data, 'easy')) {
      const r = applyAction(st, { type: 'PLACE_UNIT', player: 'p1', ...p }, data);
      if (r.ok) st = r.state;
    }
    for (const p of ai.deployUnits(st, 'p2', data, 'easy')) {
      const r = applyAction(st, { type: 'PLACE_UNIT', player: 'p2', ...p }, data);
      if (r.ok) st = r.state;
    }
    const r1 = applyAction(st, { type: 'CONFIRM_DEPLOY', player: 'p1' }, data);
    if (r1.ok) st = r1.state;
    const r2 = applyAction(st, { type: 'CONFIRM_DEPLOY', player: 'p2' }, data);
    if (r2.ok) st = r2.state;
    setGameState(st);
    gameStateRef.current = st;
    void audioEngine.playMapMusic('small_silicon_strip', false, false);
    audioEngine.playSfx('sfx_tutorial_step');
    setActiveBanner({
      kind: 'OPENING_BELL',
      title: 'TUTORIAL MATCH — SILICON STRIP',
      subtitle: 'SMALL $24 · OPEN MARKET · FOLLOW THE COACH CARD',
    });
  }, [data, ensureMapLoaded, marketFeed]);

  const leaveMatchToTitle = useCallback(() => {
    setScreen('title');
    setGameState(null);
    gameStateRef.current = null;
    setParsedMap(null);
    setSelectedUnitId(null);
    setTargetingSkill(null);
    setActiveDrawer(null);
    setActiveClash(null);
    setActiveCutIn(null);
    setActiveBanner(null);
    setTutorialStep(null);
    setPrivacyCurtainOpen(false);
    dailyChallengeRef.current = null;
    void audioEngine.playMusic('mus_title_lobby', { fadeMs: 500 });
  }, []);

  // --- Draft & Deploy Flow Wrappers ---
  const submitBlindGoddessPick = useCallback(
    (goddessId: string, draftPlayer: PlayerId = 'p1') => {
      if (!data || !gameStateRef.current) return;
      audioEngine.playSfx('sfx_ui_draft_pick');
      dispatchAction({ type: 'PICK_GODDESS', player: draftPlayer, goddessId });

      // In vs-AI modes, let AI (or Daily Challenge) pick immediately after P1
      if (matchMode !== 'hotseat' && matchMode !== 'online' && draftPlayer === 'p1') {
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
      } else if (matchMode === 'hotseat' && draftPlayer === 'p1') {
        setHotseatDraftPlayer('p2');
      }
    },
    [data, dispatchAction, matchMode, setupConfig.difficulty]
  );

  const submitArmyDraft = useCallback(
    (unitIds: string[], draftPlayer: PlayerId = 'p1') => {
      if (!data || !gameStateRef.current) return;
      const res = dispatchAction({ type: 'SUBMIT_DRAFT', player: draftPlayer, unitIds });
      if (!res.ok) return;
      audioEngine.playSfx('sfx_deploy_lock');

      if (matchMode !== 'hotseat' && matchMode !== 'online' && draftPlayer === 'p1') {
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
      } else if (matchMode === 'hotseat' && draftPlayer === 'p1') {
        setHotseatDraftPlayer('p2');
      }
    },
    [data, dispatchAction, matchMode, setupConfig.difficulty]
  );

  const autoDeployCurrentPlayer = useCallback(() => {
    if (!data || !gameStateRef.current) return;
    const p = matchMode === 'hotseat' ? viewerPlayer : 'p1';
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
    if (!gameStateRef.current) return;
    const p = matchMode === 'hotseat' ? viewerPlayer : 'p1';
    const res = dispatchAction({ type: 'CONFIRM_DEPLOY', player: p });
    if (!res.ok) return;
    audioEngine.playSfx('sfx_deploy_lock');
    if (matchMode === 'hotseat' && gameStateRef.current.phase === 'DEPLOY') {
      setViewerPlayer(p === 'p1' ? 'p2' : 'p1');
      setPrivacyCurtainOpen(true);
    }
  }, [dispatchAction, matchMode, viewerPlayer]);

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
      selectedUnit.owner !== gameState.activePlayer ||
      selectedUnit.hasMovedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      targetingSkill !== null
    ) {
      return [];
    }
    return getLegalMoves(gameState, selectedUnit.instanceId);
  }, [gameState, selectedUnit, targetingSkill]);

  const attackableTargets = useMemo(() => {
    if (
      !gameState ||
      !data ||
      !selectedUnit ||
      gameState.phase !== 'PLAYING' ||
      selectedUnit.owner !== gameState.activePlayer ||
      selectedUnit.hasAttackedThisTurn ||
      selectedUnit.hasActivatedThisTurn ||
      targetingSkill !== null
    ) {
      return [];
    }
    return getAttackableTargets(gameState, selectedUnit.instanceId);
  }, [gameState, data, selectedUnit, targetingSkill]);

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

  const deployZones = useMemo<GridPos[]>(() => {
    if (!gameState || gameState.phase !== 'DEPLOY') return [];
    const p = matchMode === 'hotseat' ? viewerPlayer : 'p1';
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

  // Zero-Click Combat Forecast on hover over attackable enemy
  const activeForecast = useMemo<CombatForecast | null>(() => {
    if (
      !gameState ||
      !data ||
      !selectedUnit ||
      !hoveredTile ||
      gameState.phase !== 'PLAYING' ||
      targetingSkill !== null ||
      selectedUnit.owner !== gameState.activePlayer
    ) {
      return null;
    }
    const target = Object.values(gameState.units).find((u) => {
      if (!u.alive || u.owner === selectedUnit.owner) return false;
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
  }, [gameState, data, selectedUnit, hoveredTile, targetingSkill, viewerPlayer]);

  // --- Board Interaction Handlers ---
  const handleUnitClick = useCallback(
    (unitId: string, pos: GridPos) => {
      const st = gameStateRef.current;
      if (!st) return;
      const clicked = st.units[unitId];
      if (!clicked) return;

      if (st.phase === 'DEPLOY') {
        if (clicked.owner === (matchMode === 'hotseat' ? viewerPlayer : 'p1')) {
          setPendingDeployUnitId(unitId);
          setSelectedUnitId(unitId);
          audioEngine.playSfx('sfx_unit_select');
        }
        return;
      }

      if (st.phase !== 'PLAYING') return;

      // Active skill targeting mode
      if (targetingSkill) {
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
      if (selectedUnitId && attackableTargetIds.has(unitId)) {
        const res = dispatchAction({
          type: 'ATTACK',
          player: st.activePlayer,
          attackerId: selectedUnitId,
          targetId: unitId,
        });
        if (res.ok) {
          setSelectedUnitId(null);
          if (isMobile) setUnitSheetState(0);
        }
        return;
      }

      // Otherwise select / inspect unit
      setSelectedUnitId(unitId);
      setHoveredTileState(pos);
      audioEngine.playSfx('sfx_unit_select');
      if (isMobile) {
        setActiveDrawer(null);
        setUnitSheetState(1);
      }
    },
    [attackableTargetIds, dispatchAction, isMobile, matchMode, selectedUnitId, targetingSkill, viewerPlayer]
  );

  const handleTileClick = useCallback(
    (pos: GridPos) => {
      const st = gameStateRef.current;
      if (!st) return;

      if (st.phase === 'DEPLOY') {
        const activeDeployId = pendingDeployUnitId ?? selectedUnitId;
        if (activeDeployId) {
          const p = matchMode === 'hotseat' ? viewerPlayer : 'p1';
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

      // Active tile-targeted skill (e.g. Daemon Personal Assistants)
      if (targetingSkill && targetingSkill.targetType === 'tile') {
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

      // Active flank-targeted skill
      if (targetingSkill && targetingSkill.targetType === 'flank') {
        const flank: FlankIndex =
          pos.x <= st.flankColumns[0][1] ? 0 : pos.x <= st.flankColumns[1][1] ? 1 : 2;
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

      // Move selected unit to reachable tile
      if (selectedUnitId) {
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
      if (isMobile) setUnitSheetState(0);
    },
    [dispatchAction, isMobile, matchMode, pendingDeployUnitId, reachableMoves, selectedUnitId, targetingSkill, viewerPlayer]
  );

  // --- Action Shortcuts ---
  const cycleNextReadyUnit = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    const readyUnits = Object.values(st.units).filter(
      (u) => u.alive && u.owner === st.activePlayer && !u.hasActivatedThisTurn
    );
    if (readyUnits.length === 0) return;
    const idx = readyUnits.findIndex((u) => u.instanceId === selectedUnitId);
    const next = readyUnits[(idx + 1) % readyUnits.length];
    setSelectedUnitId(next.instanceId);
    audioEngine.playSfx('sfx_unit_select');
    if (isMobile) setUnitSheetState(1);
  }, [isMobile, selectedUnitId]);

  const triggerEndTurn = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    if (matchMode !== 'hotseat' && st.activePlayer !== viewerPlayer) return;
    setSelectedUnitId(null);
    setTargetingSkill(null);
    if (isMobile) setUnitSheetState(0);
    dispatchAction({ type: 'END_TURN', player: st.activePlayer });
  }, [dispatchAction, isMobile, matchMode, viewerPlayer]);

  const triggerUndoMove = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || !st.pendingUndo || st.pendingUndo.locked) return;
    dispatchAction({ type: 'UNDO_MOVE', player: st.activePlayer });
  }, [dispatchAction]);

  const triggerHyperscale = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase !== 'PLAYING') return;
    dispatchAction({ type: 'ACTIVATE_HYPERSCALE', player: st.activePlayer });
  }, [dispatchAction]);

  const triggerSkillButton = useCallback(
    (actor: UnitInstance, skillId: string, skillName: string, hypeCost: number) => {
      const targetType = inferSkillTargetType(skillId);
      if (targetType === 'none') {
        dispatchAction({
          type: 'USE_SKILL',
          player: actor.owner,
          actorId: actor.instanceId,
          skillId,
        });
        setTargetingSkill(null);
      } else {
        setTargetingSkill({ actorId: actor.instanceId, skillId, skillName, targetType, hypeCost });
        setActiveDrawer(null);
        pushToast(`Select target for ${skillName} (${targetType.replace(/_/g, ' ')})`, 'warn');
      }
    },
    [dispatchAction, pushToast]
  );

  const castFlankSkill = useCallback(
    (flank: FlankIndex) => {
      if (!targetingSkill || !gameStateRef.current) return;
      const res = dispatchAction({
        type: 'USE_SKILL',
        player: gameStateRef.current.activePlayer,
        actorId: targetingSkill.actorId,
        skillId: targetingSkill.skillId,
        targetFlank: flank,
      });
      if (res.ok) setTargetingSkill(null);
    },
    [dispatchAction, targetingSkill]
  );

  const resolveProPilotChoice = useCallback(
    (payUnitIds: string[], bulkBuyout = false) => {
      if (!gameStateRef.current) return;
      dispatchAction({
        type: 'RESOLVE_PROPILOT',
        player: gameStateRef.current.activePlayer,
        payUnitIds,
        bulkBuyout,
      });
    },
    [dispatchAction]
  );

  const triggerRevealTwoDrive = useCallback(
    (unitId: string) => {
      if (!gameStateRef.current) return;
      dispatchAction({
        type: 'REVEAL_TWODRIVE_UNIT',
        player: gameStateRef.current.activePlayer,
        unitId,
      });
    },
    [dispatchAction]
  );

  const triggerSunsetUnit = useCallback(
    (unitId: string) => {
      if (!gameStateRef.current) return;
      dispatchAction({
        type: 'SUNSET_UNIT',
        player: gameStateRef.current.activePlayer,
        unitId,
      });
    },
    [dispatchAction]
  );

  const triggerForfeit = useCallback(() => {
    const st = gameStateRef.current;
    if (!st || st.phase === 'FINISHED') return;
    dispatchAction({ type: 'FORFEIT', player: matchMode === 'hotseat' ? st.activePlayer : viewerPlayer });
  }, [dispatchAction, matchMode, viewerPlayer]);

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
      gameState.activePlayer !== 'p2' ||
      activeClash !== null ||
      activeCutIn !== null
    ) {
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

    return () => window.clearTimeout(timer);
  }, [
    screen,
    gameState,
    data,
    matchMode,
    activeClash,
    activeCutIn,
    setupConfig.difficulty,
    prefs.vignetteSpeed,
    dispatchAction,
  ]);

  // --- Global Keyboard Shortcuts ---
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      if (e.key === 'Escape') {
        if (activeClash) {
          setActiveClash(null);
          return;
        }
        if (activeCutIn) {
          setActiveCutIn(null);
          return;
        }
        if (helpOpen) {
          setHelpOpen(false);
          return;
        }
        if (activeDrawer) {
          setActiveDrawer(null);
          return;
        }
        if (targetingSkill) {
          setTargetingSkill(null);
          return;
        }
        if (selectedUnitId) {
          setSelectedUnitId(null);
          setUnitSheetState(0);
          return;
        }
        if (setupModalOpen) setSetupModalOpen(false);
        if (onlineModalOpen) setOnlineModalOpen(false);
        return;
      }

      if (inInput) return;

      if (e.key === '?') {
        e.preventDefault();
        setHelpOpen((p) => !p);
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        toggleMute();
        return;
      }

      if (screen !== 'match') return;

      if (e.key === '1') {
        setCameraPreset('top_down');
      } else if (e.key === '2') {
        setCameraPreset('orbit_2_5d');
      } else if (e.key === '3') {
        setCameraPreset('eye_level');
      } else if (e.key === 'l' || e.key === 'L') {
        if (isMobile) {
          openDrawer('legend');
        } else {
          setRightRailOpen(true);
          setRightRailTab((prev) => (prev === 'legend' ? 'log' : 'legend'));
        }
      } else if (e.key === 'g' || e.key === 'G') {
        if (isMobile) openDrawer('goddess');
        else if (gameStateRef.current) {
          const g = findPlayerGoddess(gameStateRef.current, gameStateRef.current.activePlayer);
          if (g) setSelectedUnitId(g.instanceId);
        }
      } else if (e.key === 'u' || e.key === 'U') {
        triggerUndoMove();
      } else if (e.key === 'Tab') {
        if (!helpOpen && !activeDrawer) {
          e.preventDefault();
          cycleNextReadyUnit();
        }
      } else if (e.key === ' ' || e.key === 'e' || e.key === 'E') {
        if (!helpOpen && !activeDrawer && !activeClash && !activeCutIn && !privacyCurtainOpen) {
          e.preventDefault();
          triggerEndTurn();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeClash,
    activeCutIn,
    activeDrawer,
    cycleNextReadyUnit,
    helpOpen,
    isMobile,
    onlineModalOpen,
    openDrawer,
    privacyCurtainOpen,
    screen,
    selectedUnitId,
    setCameraPreset,
    setupModalOpen,
    targetingSkill,
    toggleMute,
    triggerEndTurn,
    triggerUndoMove,
  ]);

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

  const value: GameStoreValue = {
    ready,
    loadError,
    data,
    mapThemes,
    spriteIndex,
    marketFeed,
    mapsById,
    ensureMapLoaded,
    screen,
    setScreen,
    setupModalOpen,
    setSetupModalOpen,
    onlineModalOpen,
    setOnlineModalOpen,
    helpOpen,
    setHelpOpen,
    activeDrawer,
    openDrawer,
    closeAllDrawers,
    prefs,
    updatePrefs,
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
    unitSheetState,
    setUnitSheetState,
    unitDockCollapsed,
    setUnitDockCollapsed,
    rightRailOpen,
    setRightRailOpen,
    rightRailTab,
    setRightRailTab,
    privacyCurtainOpen,
    dismissPrivacyCurtain: () => setPrivacyCurtainOpen(false),
    aiThinking,
    reachableMoves,
    attackableTargetIds,
    attackableTiles,
    deployZones,
    activeForecast,
    boardEvent,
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
    castFlankSkill,
    resolveProPilotChoice,
    triggerRevealTwoDrive,
    triggerSunsetUnit,
    triggerForfeit,
    activeClash,
    dismissClash: () => setActiveClash(null),
    activeCutIn,
    dismissCutIn: () => setActiveCutIn(null),
    activeBanner,
    dismissBanner: () => setActiveBanner(null),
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
  };

  return React.createElement(GameStoreContext.Provider, { value }, children);
};

export { FACTION_LIST };
