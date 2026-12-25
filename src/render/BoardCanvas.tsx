/**
 * Nasdaqia Tactics Online v1 — `<BoardCanvas />` React Component
 *
 * Mounts the Three.js `BoardScene` with full imperative `BoardCanvasHandle` ref
 * API. If WebGL is unavailable (e.g., headless CI / disabled GPU) or the WebGL
 * context is lost, seamlessly falls back to a crisp 2D `<canvas>` tabletop
 * renderer so the board never crashes or white-screens.
 */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import boardThemesJson from '../../public/data/board_themes.json';
import { getSquadModelInfo } from '../core/combat';
import { assetUrl } from '../core/dataLoader';
import { getUnitCoverStatus, type UnitCoverStatus } from '../core/fow';
import { shouldShowUnitHighGroundBadge } from '../core/highGround';
import { isUnitActiveOnBoard } from '../core/movement';
import type { FactionKey, GridPos, PlayerId, SpriteIndex, TileType, UnitInstance } from '../core/types';
import {
  getDecodedBattleImage,
  loadDecodedBattleImage,
} from '../ui/battle/spritePreload';
import {
  applyBoardAtmosphereToElement,
  getTileAmbientFx,
  resolveBoardAtmosphere,
  type BoardThemesFile,
} from './boardAtmosphere.js';
import { BoardScene } from './BoardScene';
import { getCompassCardinalLabel } from './depthSort';
import {
  computeReachablePerimeterEdges,
  drawReachablePerimeterToContext,
  resolveMovementHighlightColor,
} from './movementHighlight';
import { computeLiveModelCount } from './StandeeManager';
import {
  CAMERA_PRESETS,
  RENDER_TEAM_COLORS,
  STANDEE_BASE_COLORS,
  STANDEE_BEVEL_COLORS,
  type BoardCanvasHandle,
  type BoardCanvasProps,
  type BoardSceneState,
  type PrewarmStats,
  type ScreenPoint,
} from './types';

function normalizeFactionKey(raw?: string | null): FactionKey | null {
  if (!raw) return null;
  const low = raw.toLowerCase();
  if (low === 'appla' || low === 'micro' || low === 'alpha' || low === 'metty' || low === 'nivi') {
    return low;
  }
  return null;
}

const BOARD_THEMES = boardThemesJson as BoardThemesFile;

let cachedSpriteIndexPromise: Promise<SpriteIndex | null> | null = null;
const EMPTY_GRID_POS: GridPos[] = Object.freeze([]) as unknown as GridPos[];

function loadDefaultSpriteIndex(): Promise<SpriteIndex | null> {
  if (!cachedSpriteIndexPromise) {
    cachedSpriteIndexPromise = fetch(assetUrl('data/sprite_index.json'))
      .then((res) => (res.ok ? (res.json() as Promise<SpriteIndex>) : null))
      .catch(() => null);
  }
  return cachedSpriteIndexPromise;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface FallbackPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  startedAt: number;
}

interface FallbackGeometry {
  originX: number;
  originY: number;
  tileW: number;
  tileH: number;
  cols: number;
  rows: number;
}

export const BoardCanvas = forwardRef<BoardCanvasHandle, BoardCanvasProps>(function BoardCanvas(
  props,
  ref
) {
  const {
    map,
    mapTheme,
    gameState,
    viewerPlayer,
    cameraPreset,
    dayNightMode = 'auto',
    vixRegimeOverride = null,
    enableV11Terrain,
    selectedUnitId = null,
    hoveredTile = null,
    reachableTiles = EMPTY_GRID_POS,
    attackableTiles = EMPTY_GRID_POS,
    demolishableTiles = EMPTY_GRID_POS,
    deployZones = EMPTY_GRID_POS,
    pendingDeployUnit = null,
    previewPath = EMPTY_GRID_POS,
    visibilityView = null,
    spriteIndex: propSpriteIndex = null,
    showCoords = false,
    showFlankDividers = true,
    reducedMotion: propReducedMotion,
    lowFx: propLowFx,
    className,
    onTileClick,
    onTileHover,
    onUnitClick,
    onCameraPresetChange,
    onReady,
    onWebGLError,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<BoardScene | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackGeomRef = useRef<FallbackGeometry>({
    originX: 0,
    originY: 0,
    tileW: 32,
    tileH: 24,
    cols: 12,
    rows: 14,
  });
  const fallbackPopupsRef = useRef<FallbackPopup[]>([]);
  const fallbackPointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const fallbackImageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const fallbackPrewarmTrackedRef = useRef<Set<string>>(new Set());
  const fallbackPrewarmLoadedRef = useRef<Set<string>>(new Set());
  const fallbackPrewarmPendingRef = useRef<Set<string>>(new Set());
  const fallbackPrewarmFallbacksRef = useRef<number>(0);
  const fallbackMatchIdRef = useRef<string | null>(null);
  const fallbackReadyFiredRef = useRef(false);
  const callbacksRef = useRef({
    onTileClick,
    onTileHover,
    onUnitClick,
    onCameraPresetChange,
    onReady,
    onWebGLError,
  });

  callbacksRef.current = {
    onTileClick,
    onTileHover,
    onUnitClick,
    onCameraPresetChange,
    onReady,
    onWebGLError,
  };

  const [autoSpriteIndex, setAutoSpriteIndex] = useState<SpriteIndex | null>(null);
  const [useFallback2D, setUseFallback2D] = useState(false);
  const [cameraYawDeg, setCameraYawDeg] = useState(0);
  const qDownRef = useRef(false);
  const eDownRef = useRef(false);
  const [docLowFx, setDocLowFx] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('low-fx') : false
  );

  const activeUnitIdentity = useMemo((): {
    faction: FactionKey | null;
    owner: PlayerId | null;
  } => {
    const selUnit = selectedUnitId ? gameState?.units?.[selectedUnitId] : undefined;
    if (selUnit) {
      return {
        faction: normalizeFactionKey(selUnit.faction),
        owner: selUnit.owner,
      };
    }
    const activePlayer = gameState?.activePlayer ?? null;
    const pState = activePlayer ? gameState?.players?.[activePlayer] : undefined;
    return {
      faction: normalizeFactionKey(pState?.faction),
      owner: activePlayer,
    };
  }, [selectedUnitId, gameState]);

  const reachablePerimeterGeom = useMemo(
    () => computeReachablePerimeterEdges(reachableTiles),
    [reachableTiles]
  );

  useEffect(() => {
    if (propLowFx !== undefined || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const sync = () => setDocLowFx(document.documentElement.classList.contains('low-fx'));
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, [propLowFx]);

  const effectiveSpriteIndex = propSpriteIndex ?? autoSpriteIndex;
  const effectiveReducedMotion = propReducedMotion ?? prefersReducedMotion();
  const effectiveLowFx = propLowFx ?? docLowFx;
  const effectiveV11 = enableV11Terrain ?? gameState?.rules.enableV11Terrain ?? true;
  const resolvedMapId =
    mapTheme?.mapId ?? map?.def.map_id ?? gameState?.mapId ?? 'small_garage_startup';
  const resolvedVix =
    vixRegimeOverride ?? gameState?.lockedMarketState?.vix?.regime ?? 'normal';

  const boardAtmosphere = useMemo(
    () =>
      resolveBoardAtmosphere({
        mapId: resolvedMapId,
        vix: resolvedVix,
        themes: BOARD_THEMES,
        fxEnabled: !effectiveLowFx && !effectiveReducedMotion,
      }),
    [resolvedMapId, resolvedVix, effectiveLowFx, effectiveReducedMotion]
  );

  useEffect(() => {
    applyBoardAtmosphereToElement(containerRef.current, boardAtmosphere);
  }, [boardAtmosphere]);

  // Auto-load sprite_index.json if caller did not supply it
  useEffect(() => {
    if (propSpriteIndex) return;
    let alive = true;
    loadDefaultSpriteIndex().then((idx) => {
      if (alive && idx) setAutoSpriteIndex(idx);
    });
    return () => {
      alive = false;
    };
  }, [propSpriteIndex]);

  const buildSceneState = useCallback(
    (): BoardSceneState => ({
      map,
      mapTheme,
      gameState,
      viewerPlayer,
      cameraPreset,
      dayNightMode,
      vixRegimeOverride,
      enableV11Terrain: effectiveV11,
      selectedUnitId,
      hoveredTile,
      reachableTiles,
      attackableTiles,
      demolishableTiles,
      deployZones,
      pendingDeployUnit,
      previewPath,
      visibilityView,
      spriteIndex: effectiveSpriteIndex,
      showCoords,
      showFlankDividers,
      reducedMotion: effectiveReducedMotion,
      lowFx: effectiveLowFx,
      boardAtmosphere,
      activeFaction: activeUnitIdentity.faction,
      activeOwner: activeUnitIdentity.owner,
    }),
    [
      map,
      mapTheme,
      gameState,
      viewerPlayer,
      cameraPreset,
      dayNightMode,
      vixRegimeOverride,
      effectiveV11,
      selectedUnitId,
      hoveredTile,
      reachableTiles,
      attackableTiles,
      demolishableTiles,
      deployZones,
      pendingDeployUnit,
      previewPath,
      visibilityView,
      effectiveSpriteIndex,
      showCoords,
      showFlankDividers,
      effectiveReducedMotion,
      effectiveLowFx,
      boardAtmosphere,
      activeUnitIdentity,
    ]
  );

  const getLivePrewarmStats = useCallback((): PrewarmStats => {
    if (!useFallback2D && sceneRef.current) {
      return sceneRef.current.getPrewarmStats();
    }
    const tracked = fallbackPrewarmTrackedRef.current;
    const loaded = fallbackPrewarmLoadedRef.current;
    const pending = fallbackPrewarmPendingRef.current;
    let loadedKeys = 0;
    let pendingKeys = 0;
    for (const key of tracked) {
      if (loaded.has(key) || getDecodedBattleImage(key)) {
        loadedKeys += 1;
      } else if (pending.has(key)) {
        pendingKeys += 1;
      }
    }
    return {
      trackedKeys: tracked.size,
      loadedKeys,
      pendingKeys,
      fallbackRenders: fallbackPrewarmFallbacksRef.current,
    };
  }, [useFallback2D]);

  const getLivePrewarmStatsRef = useRef(getLivePrewarmStats);
  getLivePrewarmStatsRef.current = getLivePrewarmStats;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    Object.defineProperty(window, '__NASDAQIA_PREWARM_STATS__', {
      configurable: true,
      enumerable: true,
      get: () => getLivePrewarmStatsRef.current(),
    });
    return () => {
      delete (window as unknown as { __NASDAQIA_PREWARM_STATS__?: unknown })
        .__NASDAQIA_PREWARM_STATS__;
    };
  }, []);

  const publishStandeeStats = useCallback(
    (
      stats: Array<{
        instanceId: string;
        defId: string;
        baseModels: number;
        liveModels: number;
        meshCount: number;
        highGroundBadgeVisible?: boolean;
        coverStatus?: UnitCoverStatus;
        coverBadgeVisible?: boolean;
      }>
    ) => {
      const container = containerRef.current;
      const maxMeshes = stats.reduce((acc, s) => Math.max(acc, s.meshCount), 0);
      if (container) {
        container.dataset.maxStandeeMeshes = String(maxMeshes);
      }
      if (typeof window !== 'undefined') {
        (window as unknown as { __NASDAQIA_STANDEE_STATS__?: unknown }).__NASDAQIA_STANDEE_STATS__ =
          stats;
      }
    },
    []
  );

  // Mount Three.js BoardScene with graceful fallback on WebGL failure / context loss
  useEffect(() => {
    const container = containerRef.current;
    if (!container || useFallback2D) return;

    let instance: BoardScene | null = null;
    try {
      instance = new BoardScene(container, buildSceneState(), {
        onTileClick: (pos) => callbacksRef.current.onTileClick?.(pos),
        onTileHover: (pos, screen) => callbacksRef.current.onTileHover?.(pos, screen),
        onUnitClick: (uid, pos) => callbacksRef.current.onUnitClick?.(uid, pos),
        onCameraPresetChange: (preset) => callbacksRef.current.onCameraPresetChange?.(preset),
        onReady: () => callbacksRef.current.onReady?.(),
        onWebGLError: (err) => {
          callbacksRef.current.onWebGLError?.(err);
          setUseFallback2D(true);
        },
      });
      sceneRef.current = instance;
      instance.setOnCameraYawChange((deg) => setCameraYawDeg(deg));
      publishStandeeStats(instance.getStandeeStats());
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      callbacksRef.current.onWebGLError?.(error);
      setUseFallback2D(true);
    }

    return () => {
      if (instance) {
        instance.setOnCameraYawChange(undefined);
        instance.dispose();
        sceneRef.current = null;
      }
      if (typeof window !== 'undefined') {
        delete (window as unknown as { __NASDAQIA_STANDEE_STATS__?: unknown })
          .__NASDAQIA_STANDEE_STATS__;
      }
    };
    // Mount once per fallback mode transition; state updates sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useFallback2D]);

  // Q / E hold-to-rotate and R shortest-arc reset in tilted 2.5D modes (disabled in top_down)
  useEffect(() => {
    if (useFallback2D || cameraPreset === 'top_down') {
      qDownRef.current = false;
      eDownRef.current = false;
      sceneRef.current?.setCameraRotateInput(0);
      return;
    }

    const isBlocked = (target: EventTarget | null): boolean => {
      if (typeof document === 'undefined') return true;
      if (document.querySelector('[role="dialog"]')) return true;
      const el = target instanceof HTMLElement ? target : document.activeElement;
      if (el instanceof HTMLElement) {
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
          return true;
        }
      }
      return false;
    };

    const syncDir = () => {
      const dir: -1 | 0 | 1 =
        qDownRef.current && !eDownRef.current
          ? 1
          : eDownRef.current && !qDownRef.current
            ? -1
            : 0;
      sceneRef.current?.setCameraRotateInput(dir);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isBlocked(e.target)) return;
      if (e.key === 'q' || e.key === 'Q') {
        qDownRef.current = true;
        syncDir();
      } else if (e.key === 'e' || e.key === 'E') {
        eDownRef.current = true;
        syncDir();
      } else if ((e.key === 'r' || e.key === 'R') && !e.repeat) {
        sceneRef.current?.resetCameraYaw();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'q' || e.key === 'Q') {
        qDownRef.current = false;
        syncDir();
      } else if (e.key === 'e' || e.key === 'E') {
        eDownRef.current = false;
        syncDir();
      }
    };

    const onBlur = () => {
      qDownRef.current = false;
      eDownRef.current = false;
      sceneRef.current?.setCameraRotateInput(0);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      qDownRef.current = false;
      eDownRef.current = false;
      sceneRef.current?.setCameraRotateInput(0);
    };
  }, [useFallback2D, cameraPreset]);

  // Push reactive state updates into running WebGL scene
  useEffect(() => {
    if (!useFallback2D && sceneRef.current) {
      sceneRef.current.applyState(buildSceneState(), false);
      publishStandeeStats(sceneRef.current.getStandeeStats());
    }
  }, [useFallback2D, buildSceneState, publishStandeeStats]);

  // ---------------------------------------------------------------------------
  // 2D `<canvas>` Headless / No-WebGL Graceful Isometric Fallback Renderer
  // ---------------------------------------------------------------------------
  const getCachedImage = useCallback((relPath: string, trackPrewarm = false): HTMLImageElement | null => {
    if (!relPath) return null;
    if (trackPrewarm) {
      fallbackPrewarmTrackedRef.current.add(relPath);
    }
    const decoded = getDecodedBattleImage(relPath);
    if (decoded) {
      if (trackPrewarm) {
        fallbackPrewarmLoadedRef.current.add(relPath);
        fallbackPrewarmPendingRef.current.delete(relPath);
      }
      return decoded;
    }
    const url = assetUrl(relPath);
    const cache = fallbackImageCacheRef.current;
    const existing = cache.get(url);
    if (existing) {
      if (existing.complete && existing.naturalWidth > 0) {
        if (trackPrewarm) {
          fallbackPrewarmLoadedRef.current.add(relPath);
          fallbackPrewarmPendingRef.current.delete(relPath);
        }
        return existing;
      }
      return null;
    }
    if (trackPrewarm) {
      fallbackPrewarmPendingRef.current.add(relPath);
    }
    void loadDecodedBattleImage(relPath, 0).then((img) => {
      if (trackPrewarm) {
        fallbackPrewarmPendingRef.current.delete(relPath);
      }
      if (img) {
        cache.set(url, img);
        if (trackPrewarm) {
          fallbackPrewarmLoadedRef.current.add(relPath);
        }
        fallbackCanvasRef.current?.dispatchEvent(new Event('assetready'));
      }
    });
    return null;
  }, []);

  // Eagerly prewarm ALL match sprites (including fogged enemies, Goddess hyperscaleIdle, MET-TOK-1) in 2D fallback
  useEffect(() => {
    if (!useFallback2D) return;
    if (!gameState) {
      fallbackMatchIdRef.current = null;
      fallbackPrewarmTrackedRef.current.clear();
      fallbackPrewarmFallbacksRef.current = 0;
      return;
    }
    const matchId = gameState.matchId ?? '__default__';
    if (fallbackMatchIdRef.current !== null && fallbackMatchIdRef.current !== matchId) {
      fallbackPrewarmTrackedRef.current.clear();
      fallbackPrewarmFallbacksRef.current = 0;
    }
    fallbackMatchIdRef.current = matchId;
    if (!effectiveSpriteIndex) return;

    const sprites = effectiveSpriteIndex.sprites;
    let hasMetty = false;
    const warmDef = (defId: string | null | undefined, forceHyper = false) => {
      if (!defId) return;
      if (defId === 'MET-GOD-1' || defId.startsWith('MET-')) hasMetty = true;
      const entry = sprites[defId];
      if (!entry) return;
      if (entry.idle) getCachedImage(entry.idle, true);
      if ((forceHyper || entry.hyperscaleIdle) && entry.hyperscaleIdle) {
        getCachedImage(entry.hyperscaleIdle, true);
      }
      if (entry.modelVariants?.['2']?.idle) {
        getCachedImage(entry.modelVariants['2'].idle, true);
      }
      if (entry.modelVariants?.['1']?.idle) {
        getCachedImage(entry.modelVariants['1'].idle, true);
      }
    };

    for (const u of Object.values(gameState.units ?? {})) {
      if (!u) continue;
      if (u.faction === 'Metty') hasMetty = true;
      warmDef(u.defId, u.unitClass === 'Goddess');
    }
    if (gameState.players) {
      for (const p of Object.values(gameState.players)) {
        if (!p) continue;
        if (p.faction === 'Metty' || p.goddessId === 'MET-GOD-1') hasMetty = true;
        warmDef(p.goddessId, true);
        for (const defId of p.draftUnitIds ?? []) warmDef(defId, false);
      }
    }
    if (hasMetty) {
      warmDef('MET-TOK-1', false);
    }
  }, [useFallback2D, gameState, effectiveSpriteIndex, getCachedImage]);

  const drawFallback2D = useCallback(() => {
    const canvas = fallbackCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 640));
    const h = Math.max(1, Math.floor(rect.height || 480));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cols = map?.def.cols ?? gameState?.cols ?? 12;
    const rows = map?.def.rows ?? gameState?.rows ?? 14;
    const isNight =
      dayNightMode === 'night'
        ? true
        : dayNightMode === 'day'
        ? false
        : Boolean(
            gameState?.rules.fogOfWarActive ??
              visibilityView?.fogOfWarActive ??
              gameState?.lockedMarketState?.fog_of_war_active ??
              false
          );

    // Seamless full-bleed backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(
      0,
      isNight
        ? mapTheme?.horizonColorNight ?? mapTheme?.horizonColor ?? '#1a2846'
        : mapTheme?.horizonColorDay ?? mapTheme?.horizonColor ?? '#b9cde0'
    );
    grad.addColorStop(
      1,
      isNight
        ? mapTheme?.fogColorNight ?? '#080d18'
        : mapTheme?.fogColorDay ?? '#c6d4e0'
    );
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const bgPath = mapTheme ? (isNight ? mapTheme.nightBackdrop : mapTheme.dayBackdrop) : '';
    const bgImg = getCachedImage(bgPath);
    if (bgImg) {
      const ia = bgImg.width / bgImg.height;
      const va = w / h;
      let dw = w;
      let dh = h;
      let dx = 0;
      let dy = 0;
      if (va > ia) {
        dh = w / ia;
        dy = (h - dh) * 0.5;
      } else {
        dw = h * ia;
        dx = (w - dw) * 0.5;
      }
      ctx.save();
      ctx.globalAlpha = isNight ? 0.68 : 0.86;
      ctx.drawImage(bgImg, dx, dy, dw, dh);
      ctx.restore();
    }

    // Compute tilted grid fit matching cameraPreset aspect compression
    const presetCfg = CAMERA_PRESETS[cameraPreset];
    const foreshorten =
      cameraPreset === 'top_down' ? 1.0 : cameraPreset === 'orbit_2_5d' ? 0.82 : 0.62;
    const pad = presetCfg.paddingFactor * 0.94;
    const rawTileW = (w * pad) / cols;
    const rawTileH = (h * pad) / (rows * foreshorten);
    const tileW = Math.max(8, Math.min(rawTileW, rawTileH));
    const tileH = tileW * foreshorten;
    const boardW = tileW * cols;
    const boardH = tileH * rows;
    const originX = (w - boardW) * 0.5;
    const originY = (h - boardH) * 0.5;

    fallbackGeomRef.current = { originX, originY, tileW, tileH, cols, rows };

    // Extruded beveled tabletop slab skirt (#0f172a / #334155)
    const rim = Math.max(5, Math.min(12, tileW * 0.16));
    const depth = Math.max(8, tileH * 0.34);
    ctx.fillStyle = '#090e1a';
    ctx.beginPath();
    ctx.roundRect(originX - rim, originY - rim + depth, boardW + rim * 2, boardH + rim * 2, 10);
    ctx.fill();
    ctx.fillStyle = isNight ? '#334155' : '#475569';
    ctx.beginPath();
    ctx.roundRect(originX - rim, originY - rim, boardW + rim * 2, boardH + rim * 2, 10);
    ctx.fill();

    // Render desaturated tiles (lifted cool-slate night contrast so features stay crisp)
    const plainA = isNight
      ? '#2b3952'
      : mapTheme?.dayPlainA ?? '#c8ced6';
    const plainB = isNight
      ? '#222f45'
      : mapTheme?.dayPlainB ?? '#bcc4cf';

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let t: TileType = gameState?.tiles?.[y]?.[x] ?? map?.tiles?.[y]?.[x]?.type ?? 'plain';
        if (
          !effectiveV11 &&
          (t === 'high_ground' ||
            t === 'hazard_cable_pit' ||
            t === 'hazard_server_vent' ||
            t === 'hazard_litigation' ||
            t === 'hazard_construction' ||
            t === 'hazard_volatility_rift')
        ) {
          t = 'plain';
        }
        const px = originX + x * tileW;
        const py = originY + y * tileH;
        let fill = (x + y) % 2 === 0 ? plainA : plainB;
        if (t === 'road') fill = isNight ? '#314763' : '#8e9bab';
        else if (t === 'grove') fill = isNight ? '#214d3a' : '#4a6b5c';
        else if (t === 'rubble') fill = isNight ? '#3f4759' : '#717987';
        else if (t === 'river') fill = isNight ? '#0e5d7d' : '#0f7694';
        else if (t === 'bridge') fill = isNight ? '#5c6f8a' : '#6f829c';
        else if (t === 'wall') fill = isNight ? '#4f5e75' : '#7c8ba1';
        else if (t === 'high_ground') fill = isNight ? '#44546d' : '#8592a4';
        else if (t === 'hazard_cable_pit') fill = '#323238';
        else if (t === 'hazard_server_vent') fill = '#3d3633';
        else if (t === 'hazard_litigation') fill = '#4d4841';
        else if (t === 'hazard_construction') fill = '#474747';
        else if (t === 'hazard_volatility_rift') fill = '#2b2542';

        ctx.fillStyle = fill;
        ctx.fillRect(px, py, tileW + 0.5, tileH + 0.5);

        if (t === 'road') {
          ctx.fillStyle = 'rgba(56,189,248,0.42)';
          ctx.fillRect(px + tileW * 0.44, py + tileH * 0.2, tileW * 0.12, tileH * 0.6);
        } else if (t === 'grove') {
          // Planter frame + layered cypress/bonsai corner tufts
          ctx.strokeStyle = isNight ? '#475569' : '#94a3b8';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 2, py + 2, tileW - 4, tileH - 4);
          ctx.fillStyle = '#2d6a4f';
          ctx.beginPath();
          ctx.arc(px + tileW * 0.24, py + tileH * 0.26, tileW * 0.15, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#3a7a5c';
          ctx.beginPath();
          ctx.moveTo(px + tileW * 0.78, py + tileH * 0.12);
          ctx.lineTo(px + tileW * 0.88, py + tileH * 0.4);
          ctx.lineTo(px + tileW * 0.68, py + tileH * 0.4);
          ctx.closePath();
          ctx.fill();
        } else if (t === 'rubble') {
          // Tilted server rack w/ amber/cyan LED dots + Jersey barrier
          ctx.fillStyle = '#2b3344';
          ctx.fillRect(px + tileW * 0.1, py + tileH * 0.12, tileW * 0.28, tileH * 0.22);
          ctx.fillStyle = (x + y) % 2 === 0 ? '#38bdf8' : '#f59e0b';
          ctx.fillRect(px + tileW * 0.15, py + tileH * 0.18, Math.max(2, tileW * 0.08), 2);
          ctx.fillStyle = 'rgba(203,213,225,0.45)';
          ctx.fillRect(px + tileW * 0.66, py + tileH * 0.14, tileW * 0.22, tileH * 0.12);
          ctx.fillStyle = '#64748b';
          ctx.fillRect(px + tileW * 0.6, py + tileH * 0.72, tileW * 0.28, Math.max(3, tileH * 0.14));
        } else if (t === 'river') {
          // Clear cyan coolant bed conduits + gentle shimmer ripple lines
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.34)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(px + 2, py + tileH * 0.32);
          ctx.lineTo(px + tileW - 2, py + tileH * 0.32);
          ctx.moveTo(px + 2, py + tileH * 0.68);
          ctx.lineTo(px + tileW - 2, py + tileH * 0.68);
          ctx.stroke();
          const riverFx = getTileAmbientFx('river', boardAtmosphere);
          if (riverFx) {
            ctx.save();
            ctx.globalAlpha = riverFx.opacity;
            ctx.strokeStyle = riverFx.tint;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(px + tileW * 0.16, py + tileH * 0.5);
            ctx.quadraticCurveTo(px + tileW * 0.5, py + tileH * 0.36, px + tileW * 0.84, py + tileH * 0.52);
            ctx.stroke();
            ctx.restore();
          }
        } else if (t === 'wall') {
          // Bright architectural concrete/glass pillar (no dark void blocks)
          ctx.strokeStyle = boardAtmosphere.rimHighlight || '#93c5fd';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 2, py + 2, tileW - 4, tileH - 4);
          ctx.fillStyle = 'rgba(241, 245, 249, 0.22)';
          ctx.fillRect(px + 4, py + 4, tileW - 8, tileH * 0.38);
        } else if (t === 'bridge') {
          // Steel truss rails & bridgehead beacon dots with clear water visible on edges
          ctx.fillStyle = isNight ? 'rgba(14, 93, 125, 0.65)' : 'rgba(15, 118, 148, 0.55)';
          ctx.fillRect(px, py, tileW, Math.max(2, tileH * 0.12));
          ctx.fillRect(px, py + tileH * 0.88, tileW, Math.max(2, tileH * 0.12));
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2;
          ctx.strokeRect(px + 1, py + 1, tileW - 2, tileH - 2);
          ctx.fillStyle = boardAtmosphere.rimHighlight || (isNight ? '#7dd3fc' : '#f59e0b');
          ctx.fillRect(px + 2, py + 2, 3, 3);
          ctx.fillRect(px + tileW - 5, py + 2, 3, 3);
        } else if (t === 'high_ground') {
          // Edge-lit rim + corner bollards + stair ticks
          ctx.fillStyle = 'rgba(186,230,253,0.28)';
          ctx.fillRect(px + 2, py + 2, tileW - 4, tileH - 4);
          ctx.strokeStyle = isNight ? 'rgba(103,232,249,0.55)' : 'rgba(224,242,254,0.85)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 1.5, py + 1.5, tileW - 3, tileH - 3);
          ctx.fillStyle = '#fde68a';
          for (const [bx, by] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
            ctx.beginPath();
            ctx.arc(px + tileW * bx, py + tileH * by, Math.max(1.5, tileW * 0.045), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (t === 'hazard_cable_pit') {
          ctx.strokeStyle = '#9a633b';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(px + 2, py + tileH * 0.35);
          ctx.lineTo(px + tileW - 2, py + tileH * 0.65);
          ctx.stroke();
          ctx.strokeStyle = '#67e8f9';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(px + tileW * 0.25, py + tileH * 0.45);
          ctx.lineTo(px + tileW * 0.48, py + tileH * 0.28);
          ctx.lineTo(px + tileW * 0.62, py + tileH * 0.62);
          ctx.lineTo(px + tileW * 0.8, py + tileH * 0.4);
          ctx.stroke();
        } else if (t === 'hazard_server_vent') {
          ctx.fillStyle = 'rgba(234,88,12,0.62)';
          ctx.fillRect(px + tileW * 0.16, py + tileH * 0.26, tileW * 0.68, Math.max(2, tileH * 0.1));
          ctx.fillRect(px + tileW * 0.16, py + tileH * 0.56, tileW * 0.68, Math.max(2, tileH * 0.1));
          const ventFx = getTileAmbientFx('hazard_server_vent', boardAtmosphere);
          if (ventFx) {
            ctx.save();
            ctx.globalAlpha = ventFx.opacity;
            ctx.fillStyle = ventFx.tint;
            ctx.beginPath();
            ctx.arc(px + tileW * 0.36, py + tileH * 0.42, tileW * 0.14, 0, Math.PI * 2);
            ctx.arc(px + tileW * 0.62, py + tileH * 0.34, tileW * 0.12, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (t === 'hazard_litigation') {
          ctx.save();
          ctx.strokeStyle = '#b45309';
          ctx.lineWidth = Math.max(2, tileW * 0.06);
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(px + 3, py + 3);
          ctx.lineTo(px + tileW - 3, py + tileH - 3);
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = '#475569';
          for (const [ox, oy] of [[2, 2], [tileW - 5, 2], [2, tileH - 5], [tileW - 5, tileH - 5]]) {
            ctx.fillRect(px + ox, py + oy, 3, 3);
          }
        } else if (t === 'hazard_construction') {
          ctx.fillStyle = '#9a3412';
          ctx.beginPath();
          ctx.moveTo(px + tileW * 0.22, py + tileH * 0.14);
          ctx.lineTo(px + tileW * 0.32, py + tileH * 0.36);
          ctx.lineTo(px + tileW * 0.12, py + tileH * 0.36);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px + tileW * 0.6, py + tileH * 0.18);
          ctx.lineTo(px + tileW * 0.86, py + tileH * 0.38);
          ctx.stroke();
        } else if (t === 'hazard_volatility_rift') {
          ctx.strokeStyle = 'rgba(245,158,11,0.65)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + tileW * 0.16, py + tileH * 0.16, tileW * 0.68, tileH * 0.68);
          const barW = Math.max(2, tileW * 0.1);
          for (let b = 0; b < 4; b++) {
            ctx.fillStyle = (x + y + b) % 2 === 0 ? '#00e5a0' : '#ff5277';
            ctx.fillRect(px + tileW * (0.2 + b * 0.16), py + tileH * (0.26 + (b % 2) * 0.18), barW, tileH * 0.34);
          }
        }
      }
    }

    // Exchange points (octagonal holo-ring + glowing `$` beacon shifting to owner Cyan / Rose)
    const eps =
      gameState?.exchangePoints ??
      map?.def.exchange_points.map((ep) => ({
        id: ep.id,
        tiles: ep.tiles.map(([x, y]) => ({ x, y })),
        owner: null as 'p1' | 'p2' | null,
      })) ??
      [];
    for (const ep of eps) {
      if (ep.tiles.length === 0) continue;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const t of ep.tiles) {
        if (t.x < minX) minX = t.x;
        if (t.x > maxX) maxX = t.x;
        if (t.y < minY) minY = t.y;
        if (t.y > maxY) maxY = t.y;
      }
      const cx = originX + ((minX + maxX + 1) * 0.5) * tileW;
      const cy = originY + ((minY + maxY + 1) * 0.5) * tileH;
      const rad = (ep.tiles.length === 4 ? 0.92 : 0.44) * Math.min(tileW, tileH);
      const col =
        ep.owner === 'p1'
          ? RENDER_TEAM_COLORS.p1
          : ep.owner === 'p2'
          ? RENDER_TEAM_COLORS.p2
          : '#f59e0b';
      const drawOctagon = (r: number) => {
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
          const ox = cx + Math.cos(a) * r;
          const oy = cy + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(ox, oy);
          else ctx.lineTo(ox, oy);
        }
        ctx.closePath();
      };
      ctx.fillStyle = '#3b2f14';
      drawOctagon(rad);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, rad * 0.14);
      ctx.stroke();
      const epFx = getTileAmbientFx('exchange_point', boardAtmosphere);
      if (epFx) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.28, epFx.opacity + 0.16);
        ctx.strokeStyle = ep.owner ? col : epFx.tint;
        ctx.lineWidth = Math.max(1.5, rad * 0.08);
        drawOctagon(rad * 1.16);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = col;
      ctx.font = `800 ${Math.max(10, Math.round(rad * 1.15))}px "Chakra Petch", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('$', cx, cy + 1);
    }

    // Diegetic flank dividers
    const flankCols = gameState?.flankColumns ?? map?.flankColumns;
    if (showFlankDividers && flankCols) {
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(245,158,11,0.7)';
      ctx.lineWidth = 2;
      for (const boundary of [flankCols[0][1] + 1, flankCols[1][1] + 1]) {
        const bx = originX + boundary * tileW;
        ctx.beginPath();
        ctx.moveTo(bx, originY);
        ctx.lineTo(bx, originY + boardH);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Interior overlays
    const fillInterior = (list: readonly GridPos[], rgba: string) => {
      ctx.fillStyle = rgba;
      for (const t of list) {
        const padX = tileW * 0.12;
        const padY = tileH * 0.12;
        ctx.fillRect(
          originX + t.x * tileW + padX,
          originY + t.y * tileH + padY,
          tileW - padX * 2,
          tileH - padY * 2
        );
      }
    };
    fillInterior(deployZones, viewerPlayer === 'p2' ? 'rgba(251,113,133,0.22)' : 'rgba(56,189,248,0.22)');
    if (reachableTiles.length > 0) {
      drawReachablePerimeterToContext(ctx, {
        tiles: reachableTiles,
        geometry: reachablePerimeterGeom,
        factionColor: resolveMovementHighlightColor(
          activeUnitIdentity.faction,
          activeUnitIdentity.owner
        ),
        originX,
        originY,
        tileW,
        tileH,
        canvasW: w,
        canvasH: h,
      });
    }
    fillInterior(attackableTiles, 'rgba(255,77,106,0.34)');
    fillInterior(demolishableTiles, 'rgba(245,158,11,0.36)');

    if (previewPath.length >= 2) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = Math.max(2, tileW * 0.1);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      previewPath.forEach((p, idx) => {
        const px = originX + (p.x + 0.5) * tileW;
        const py = originY + (p.y + 0.5) * tileH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Forecast of War fog veil (translucent slate-indigo so terrain stays legible)
    if (visibilityView?.fogOfWarActive) {
      ctx.fillStyle = 'rgba(16, 27, 51, 0.46)';
      for (let y = 0; y < rows; y++) {
        const vRow = visibilityView.visibleTiles[y];
        for (let x = 0; x < cols; x++) {
          if (vRow && !vRow[x]) {
            ctx.fillRect(originX + x * tileW, originY + y * tileH, tileW + 0.5, tileH + 0.5);
          }
        }
      }
    }

    // Hover bracket
    if (hoveredTile) {
      const px = originX + hoveredTile.x * tileW;
      const py = originY + hoveredTile.y * tileH;
      ctx.strokeStyle = '#f3f6fb';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 2, py + 2, tileW - 4, tileH - 4);
    }

    // Units (Rimless solid discs + 2x2 Obsidian plinths + ▲/▼ badges)
    if (gameState) {
      const visibleIds = visibilityView?.fogOfWarActive
        ? new Set(visibilityView.visibleUnitIds)
        : null;
      const units = Object.values(gameState.units)
        .filter((u): u is UnitInstance => isUnitActiveOnBoard(u))
        .filter(
          (u) =>
            !visibleIds ||
            viewerPlayer === 'spectator' ||
            u.owner === viewerPlayer ||
            visibleIds.has(u.instanceId)
        )
        .sort((a, b) => a.y - b.y);

      // Pass 1: selection bloom, rimless discs, and cutout sprites sorted by Y
      for (const u of units) {
        const is2x2 = u.footprint === '2x2';
        const cx = originX + (u.x + (is2x2 ? 1.0 : 0.5)) * tileW;
        const cy = originY + (u.y + (is2x2 ? 1.0 : 0.5)) * tileH;
        const baseColor = STANDEE_BASE_COLORS[u.unitClass] ?? '#94a3b8';
        const bevelColor = STANDEE_BEVEL_COLORS[u.unitClass] ?? '#475569';
        const isSel = u.instanceId === selectedUnitId;

        if (isSel) {
          const rg = ctx.createRadialGradient(cx, cy, tileW * 0.1, cx, cy, tileW * (is2x2 ? 1.4 : 0.72));
          rg.addColorStop(0, 'rgba(253,224,71,0.75)');
          rg.addColorStop(1, 'rgba(253,224,71,0)');
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.arc(cx, cy, tileW * (is2x2 ? 1.4 : 0.72), 0, Math.PI * 2);
          ctx.fill();
        }

        if (is2x2) {
          const sw = tileW * 1.8;
          const sh = tileH * 1.8;
          ctx.fillStyle = bevelColor;
          ctx.beginPath();
          ctx.roundRect(cx - sw / 2, cy - sh / 2 + 4, sw, sh, 8);
          ctx.fill();
          ctx.fillStyle = baseColor;
          ctx.beginPath();
          ctx.roundRect(cx - sw / 2, cy - sh / 2, sw, sh, 8);
          ctx.fill();
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(cx - sw / 2 + 4, cy - sh / 2 + 4, sw - 8, sh - 8, 6);
          ctx.stroke();
        } else {
          const r = tileW * (u.unitClass === 'Goddess' ? 0.44 : u.unitClass === 'Executive' ? 0.41 : 0.37);
          const ry = r * foreshorten;
          ctx.fillStyle = bevelColor;
          ctx.beginPath();
          ctx.ellipse(cx, cy + 3, r, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = baseColor;
          ctx.beginPath();
          ctx.ellipse(cx, cy, r, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        const entry = effectiveSpriteIndex?.sprites?.[u.defId];
        const modelInfo = getSquadModelInfo(u);
        const liveModels = modelInfo.models;
        let spritePath: string | null | undefined;
        if (u.isHyperscale && entry?.hyperscaleIdle) {
          spritePath = entry.hyperscaleIdle;
        } else if (!u.isHyperscale && u.baseModels > 1 && liveModels > 0 && liveModels < u.baseModels) {
          spritePath = entry?.modelVariants?.[String(liveModels) as '1' | '2']?.idle ?? entry?.idle;
        } else {
          spritePath = entry?.idle;
        }
        const img = spritePath ? getCachedImage(spritePath, true) : null;
        const isTwoDriveHidden = u.hiddenByTwoDrive && !u.revealedByPaidHype && u.owner !== viewerPlayer;
        ctx.save();
        if (u.hasActivatedThisTurn) ctx.globalAlpha = 0.72;
        if (img && !isTwoDriveHidden) {
          const isTopDown = cameraPreset === 'top_down';
          const sz = tileW * (is2x2 ? (isTopDown ? 1.62 : 1.66) : isTopDown ? 0.93 : 0.96);
          ctx.drawImage(img, cx - sz / 2, cy - sz * (isTopDown ? 0.64 : 0.85), sz, sz);
        } else {
          if (!isTwoDriveHidden) {
            fallbackPrewarmFallbacksRef.current += 1;
          }
          ctx.fillStyle = u.unitClass === 'Signature' ? '#f8fafc' : '#05080f';
          ctx.font = `800 ${Math.max(8, Math.round(tileW * (is2x2 ? 0.42 : 0.28)))}px "Chakra Petch", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const lbl = isTwoDriveHidden ? '?' : u.unitClass.split(' ').map((s) => s[0]).join('').slice(0, 2);
          ctx.fillText(lbl, cx, cy);
        }
        ctx.restore();
      }

      // Pass 2: HP bars, model pips, and High-Ground badges (never covered by South sprites!)
      for (const u of units) {
        const is2x2 = u.footprint === '2x2';
        const cx = originX + (u.x + (is2x2 ? 1.0 : 0.5)) * tileW;
        const cy = originY + (u.y + (is2x2 ? 1.0 : 0.5)) * tileH;
        const modelInfo = getSquadModelInfo(u);
        const liveModels = modelInfo.models;
        const atkPct = Math.round(modelInfo.atkMultiplier * 100);
        const isTwoDriveHidden = u.hiddenByTwoDrive && !u.revealedByPaidHype && u.owner !== viewerPlayer;
        const teamHex = u.owner === 'p1' ? RENDER_TEAM_COLORS.p1 : RENDER_TEAM_COLORS.p2;
        const showModelRow = u.baseModels > 1 && !isTwoDriveHidden && tileW >= 18;
        const barW = Math.max(12, Math.min(is2x2 ? tileW * 1.4 : tileW * 0.92, is2x2 ? 78 : 56));
        const barH = showModelRow ? 16 : 8;
        const barX = cx - barW / 2;
        const barY = cy + tileH * (is2x2 ? 0.52 : 0.2);

        ctx.fillStyle = 'rgba(9,14,26,0.92)';
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, 3);
        ctx.fill();

        const hpBarY = showModelRow ? barY + 9 : barY + 1;
        const hpBarH = 5;

        ctx.fillStyle = teamHex;
        ctx.beginPath();
        const ax = barX + 4;
        if (u.owner === 'p1') {
          ctx.moveTo(ax, hpBarY);
          ctx.lineTo(ax + 2.5, hpBarY + hpBarH);
          ctx.lineTo(ax - 2.5, hpBarY + hpBarH);
        } else {
          ctx.moveTo(ax - 2.5, hpBarY);
          ctx.lineTo(ax + 2.5, hpBarY);
          ctx.lineTo(ax, hpBarY + hpBarH);
        }
        ctx.closePath();
        ctx.fill();

        const trackX = barX + 8;
        const fillW = Math.max(0, barW - 10);

        if (showModelRow) {
          const pipY = barY + 4.5;
          const pipR = 2;
          const pipGap = 5.5;
          for (let i = 0; i < u.baseModels; i++) {
            const px = trackX + 2 + i * pipGap;
            ctx.beginPath();
            ctx.arc(px, pipY, pipR, 0, Math.PI * 2);
            ctx.fillStyle = i < liveModels ? '#fef08a' : '#334155';
            ctx.fill();
          }
          if (barW >= 42) {
            const atkColor = atkPct <= 35 ? '#fb7185' : atkPct < 100 ? '#fbbf24' : '#e2e8f0';
            ctx.fillStyle = atkColor;
            ctx.font = '700 7px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            const readout = barW >= 54 ? `${liveModels}/${u.baseModels} ${atkPct}%` : `${atkPct}%`;
            ctx.fillText(readout, barX + barW - 2, pipY + 0.5);
          }
        }

        ctx.fillStyle = '#1e293b';
        ctx.fillRect(trackX, hpBarY + 0.5, fillW, 4);

        if (isTwoDriveHidden) {
          ctx.fillStyle = '#818cf8';
          ctx.font = '700 6px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('SYNC', trackX + fillW / 2, hpBarY + 2.5);
        } else {
          const hpPct = u.maxHp > 0 ? Math.max(0, Math.min(1, u.hp / u.maxHp)) : 0;
          ctx.fillStyle = u.isHyperscale ? '#fbbf24' : teamHex;
          ctx.fillRect(trackX, hpBarY + 0.5, fillW * hpPct, 4);

          ctx.fillStyle = 'rgba(5, 8, 15, 0.78)';
          if (u.baseModels >= 3) {
            ctx.fillRect(trackX + fillW * 0.34, hpBarY + 0.5, 1.2, 4);
            ctx.fillRect(trackX + fillW * 0.67, hpBarY + 0.5, 1.2, 4);
          } else if (u.baseModels === 2) {
            ctx.fillRect(trackX + fillW * 0.51, hpBarY + 0.5, 1.2, 4);
          }
        }

        // High-Ground & Cover/Hidden status badges floating 6px above HP bar
        const hasHg = Boolean(!isTwoDriveHidden && gameState && shouldShowUnitHighGroundBadge(gameState, u));
        const coverStatus: UnitCoverStatus =
          !isTwoDriveHidden && gameState ? getUnitCoverStatus(gameState, u) : 'none';
        if (hasHg) {
          const hgX = coverStatus !== 'none' ? cx - 10 : cx;
          const hgY = barY - 6;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.beginPath();
          ctx.roundRect(hgX - 9, hgY - 4, 18, 8, 3);
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#fbbf24';
          ctx.font = '800 6px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('HG', hgX, hgY + 0.3);
        }
        if (coverStatus !== 'none') {
          const badgeSize = 14;
          const badgeCx = hasHg ? cx + 11 : cx;
          const badgeCy = barY - 6 - badgeSize * 0.5;
          const relIcon =
            coverStatus === 'hidden'
              ? 'assets/tiles/production/icons/hidden_cover_badge.webp'
              : 'assets/tiles/production/icons/cover_shield_badge.webp';
          const iconImg = getCachedImage(relIcon);
          if (iconImg && iconImg.complete && iconImg.naturalWidth > 0) {
            ctx.drawImage(iconImg, badgeCx - badgeSize * 0.5, badgeCy - badgeSize * 0.5, badgeSize, badgeSize);
          } else {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
            ctx.beginPath();
            ctx.arc(badgeCx, badgeCy, 6.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#d4af37';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = '#d4af37';
            ctx.font = '800 6px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(coverStatus === 'hidden' ? 'H' : 'C', badgeCx, badgeCy + 0.3);
          }
        }
      }
      publishStandeeStats(
        units.map((u) => {
          const isTwoDriveHidden =
            u.hiddenByTwoDrive && !u.revealedByPaidHype && u.owner !== viewerPlayer;
          const hasHg = Boolean(!isTwoDriveHidden && gameState && shouldShowUnitHighGroundBadge(gameState, u));
          const coverStatus: UnitCoverStatus =
            !isTwoDriveHidden && gameState ? getUnitCoverStatus(gameState, u) : 'none';
          return {
            instanceId: u.instanceId,
            defId: u.defId,
            baseModels: u.baseModels,
            liveModels: computeLiveModelCount(u),
            meshCount: 1,
            highGroundBadgeVisible: hasHg,
            coverStatus,
            coverBadgeVisible: coverStatus !== 'none',
          };
        })
      );
    } else {
      publishStandeeStats([]);
    }

    // Popups (with jitter stacking so simultaneous AoE popups never overlap unreadably)
    const now = performance.now();
    fallbackPopupsRef.current = fallbackPopupsRef.current.filter((p) => now - p.startedAt < 1100);
    const seenByTile = new Map<string, number>();
    for (const p of fallbackPopupsRef.current) {
      const k = `${p.x},${p.y}`;
      const stackIdx = seenByTile.get(k) ?? 0;
      seenByTile.set(k, stackIdx + 1);
      const progress = (now - p.startedAt) / 1100;
      const sx = stackIdx === 0 ? 0 : stackIdx % 2 === 1 ? 18 : -18;
      const sy = stackIdx * 20;
      const px = originX + (p.x + 0.5) * tileW + sx;
      const py = originY + (p.y + 0.2) * tileH - progress * 30 - sy;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - progress * 0.9);
      ctx.font = 'italic 800 15px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(5, 8, 15, 0.95)';
      ctx.strokeText(p.text, px, py);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, px, py);
      ctx.restore();
    }
  }, [
    map,
    mapTheme,
    gameState,
    viewerPlayer,
    cameraPreset,
    dayNightMode,
    effectiveV11,
    selectedUnitId,
    hoveredTile,
    reachableTiles,
    reachablePerimeterGeom,
    activeUnitIdentity,
    attackableTiles,
    demolishableTiles,
    deployZones,
    previewPath,
    visibilityView,
    effectiveSpriteIndex,
    showFlankDividers,
    boardAtmosphere,
    getCachedImage,
    publishStandeeStats,
  ]);

  const drawFallback2DRef = useRef(drawFallback2D);
  drawFallback2DRef.current = drawFallback2D;
  const fallbackPopupRafRef = useRef<number | null>(null);

  const scheduleFallbackPopupFrame = useCallback(() => {
    if (fallbackPopupRafRef.current !== null) return;
    const step = () => {
      fallbackPopupRafRef.current = null;
      drawFallback2DRef.current();
      if (fallbackPopupsRef.current.length > 0) {
        fallbackPopupRafRef.current = requestAnimationFrame(step);
      }
    };
    fallbackPopupRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    if (!useFallback2D) return;
    drawFallback2D();
    if (!fallbackReadyFiredRef.current) {
      fallbackReadyFiredRef.current = true;
      callbacksRef.current.onReady?.();
    }
  }, [useFallback2D, drawFallback2D]);

  useEffect(() => {
    if (!useFallback2D) return;
    const canvas = fallbackCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const onAssetReady = () => drawFallback2DRef.current();
    canvas.addEventListener('assetready', onAssetReady);
    const ro = new ResizeObserver(() => drawFallback2DRef.current());
    ro.observe(container);
    return () => {
      canvas.removeEventListener('assetready', onAssetReady);
      ro.disconnect();
      if (fallbackPopupRafRef.current !== null) {
        cancelAnimationFrame(fallbackPopupRafRef.current);
        fallbackPopupRafRef.current = null;
      }
    };
  }, [useFallback2D]);

  // Imperative BoardCanvasHandle API
  useImperativeHandle(
    ref,
    () => ({
      resetCamera: () => sceneRef.current?.resetCamera(),
      focusTile: (x: number, y: number) => sceneRef.current?.focusTile(x, y),
      triggerAttackAnim: (from: GridPos, to: GridPos, isCrit?: boolean, isMissile?: boolean) => {
        sceneRef.current?.triggerAttackAnim(from, to, isCrit, isMissile);
      },
      triggerHitPopup: (x: number, y: number, text: string, color?: string) => {
        if (useFallback2D) {
          fallbackPopupsRef.current.push({
            x,
            y,
            text,
            color: color ?? '#f3f6fb',
            startedAt: performance.now(),
          });
          drawFallback2DRef.current();
          scheduleFallbackPopupFrame();
        } else {
          sceneRef.current?.triggerHitPopup(x, y, text, color);
        }
      },
      triggerMoveAnim: (unitId: string, path: readonly GridPos[]) => {
        sceneRef.current?.triggerMoveAnim(unitId, path);
      },
      projectTileToScreen: (x: number, y: number): ScreenPoint | null => {
        if (useFallback2D) {
          const g = fallbackGeomRef.current;
          return {
            x: g.originX + (x + 0.5) * g.tileW,
            y: g.originY + (y + 0.5) * g.tileH,
          };
        }
        return sceneRef.current?.projectTileToScreen(x, y) ?? null;
      },
      getPrewarmStats: () => getLivePrewarmStats(),
    }),
    [useFallback2D, drawFallback2D, getLivePrewarmStats]
  );

  // Fallback pointer handlers (with 9px tap-slop deadzone)
  const hitFallbackTile = (clientX: number, clientY: number): GridPos | null => {
    const canvas = fallbackCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const g = fallbackGeomRef.current;
    const x = Math.floor((clientX - rect.left - g.originX) / g.tileW);
    const y = Math.floor((clientY - rect.top - g.originY) / g.tileH);
    if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) return null;
    return { x, y };
  };

  return (
    <div
      ref={containerRef}
      className={className ? `board-atmosphere-stage ${className}` : 'board-atmosphere-stage'}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
        background: '#080d18',
      }}
      data-renderer={useFallback2D ? 'canvas2d-fallback' : 'webgl3d'}
      aria-label="Nasdaqia Tactics 2.5D Tactical Board"
    >
      {useFallback2D && (
        <canvas
          ref={fallbackCanvasRef}
          style={{ display: 'block', width: '100%', height: '100%', touchAction: 'none' }}
          onPointerDown={(e) => {
            fallbackPointerDownRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const start = fallbackPointerDownRef.current;
            fallbackPointerDownRef.current = null;
            if (!start) return;
            if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 9) return;
            const pos = hitFallbackTile(e.clientX, e.clientY);
            if (!pos) return;
            if (gameState && onUnitClick) {
              const visibleIds = visibilityView?.fogOfWarActive
                ? new Set(visibilityView.visibleUnitIds)
                : null;
              const hitUnit = Object.values(gameState.units).find(
                (u) =>
                  isUnitActiveOnBoard(u) &&
                  (!visibleIds ||
                    viewerPlayer === 'spectator' ||
                    u.owner === viewerPlayer ||
                    visibleIds.has(u.instanceId)) &&
                  pos.x >= u.x &&
                  pos.x <= u.x + (u.footprint === '2x2' ? 1 : 0) &&
                  pos.y >= u.y &&
                  pos.y <= u.y + (u.footprint === '2x2' ? 1 : 0)
              );
              if (hitUnit) {
                onUnitClick(hitUnit.instanceId, { x: hitUnit.x, y: hitUnit.y });
                return;
              }
            }
            onTileClick?.(pos);
          }}
          onPointerMove={(e) => {
            const pos = hitFallbackTile(e.clientX, e.clientY);
            if (!pos) {
              onTileHover?.(null, null);
              return;
            }
            const g = fallbackGeomRef.current;
            onTileHover?.(pos, {
              x: g.originX + (pos.x + 0.5) * g.tileW,
              y: g.originY + (pos.y + 0.5) * g.tileH,
            });
          }}
          onPointerLeave={() => onTileHover?.(null, null)}
        />
      )}
      {!useFallback2D && cameraPreset !== 'top_down' && (
        <button
          type="button"
          data-testid="camera-compass-btn"
          className={`board-compass-btn${cameraYawDeg !== 0 ? ' is-rotated' : ''}`}
          onClick={() => sceneRef.current?.resetCameraYaw()}
          aria-label="Reset camera rotation to 0 degrees"
          title="Reset camera angle (R) — Q/E or Right-drag to rotate"
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            style={{ transform: `rotate(${-cameraYawDeg}deg)` }}
          >
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
            <polygon points="12,3.5 15.2,12 12,10.4 8.8,12" fill="#fb7185" />
            <polygon points="12,20.5 15.2,12 12,13.6 8.8,12" fill="#94a3b8" />
            <circle cx="12" cy="12" r="1.4" fill="#f8fafc" />
          </svg>
          <span className="board-compass-label">
            <span>{getCompassCardinalLabel(cameraYawDeg)}</span>
            {cameraYawDeg !== 0 && (
              <span className="board-compass-deg">{cameraYawDeg}°</span>
            )}
          </span>
        </button>
      )}
      <div className="board-atmosphere-overlay" aria-hidden="true" />
    </div>
  );
});
