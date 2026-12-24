/**
 * Nasdaqia Tactics Online v1 — AAA Web Audio Engine
 *
 * - Loads `data/music_manifest.json` and `data/sfx_manifest.json` via `assetUrl()`
 *   so every fetch works on both localhost (`/`) and GitHub Pages subpaths.
 * - Prefers `.mp3` universally (zero WebKit/iOS `.ogg` NotSupportedError retry loss)
 *   with automatic `.ogg` fallback on real codec/media errors.
 * - Includes built-in bootstrap entries for `mus_title_lobby` and `sfx_opening_bell_ring`
 *   so tapping "ENTER STOCK EXCHANGE" plays audio synchronously inside the tap turn
 *   even before JSON manifests finish loading.
 * - On mobile / iOS / WebKit / standalone PWA, plays music directly on a single
 *   persistently unlocked HTMLAudioElement (never routed through
 *   `createMediaElementSource`, never `crossOrigin = 'anonymous'`, never gated behind
 *   `AudioContext.state === 'running'`).
 * - On desktop browsers, uses dual crossfading HTMLAudio decks routed through Web Audio
 *   `GainNode`s and an `AnalyserNode` for real-time Jukebox frequency bars.
 * - Handles iOS `'interrupted'` AudioContext state and app foreground resume.
 * - Lazily fetches and decodes SFX (`fetch` + `decodeAudioData`) with polyphony pooling.
 * - Persists `masterVolume`, `musicVolume`, `sfxVolume`, and `muted` under
 *   `localStorage["nasdaqia_audio_prefs_v1"]`.
 */

import { assetUrl } from '../core/dataLoader';
import { isMarketOpenNow } from '../core/marketFeed';
import { normalizeMapId } from '../core/seasonal';
import type { MarketState } from '../core/types';

export const AUDIO_PREFS_STORAGE_KEY = 'nasdaqia_audio_prefs_v1';
const DEFAULT_CROSSFADE_MS = 1200;
const DEFAULT_STOP_FADE_MS = 350;
const MAX_TOTAL_SFX_VOICES = 24;
const DEFAULT_MAX_VOICES_PER_CUE = 4;
const ANALYSER_FFT_SIZE = 256; // 128 frequency bins

export interface AudioEngineOptions {
  /** Override automatic mobile/WebKit/PWA direct-media single-deck mode (useful for tests). */
  forceDirectMusic?: boolean;
}

export interface MusicTrackEntry {
  id: string;
  title: string;
  genre: string;
  mapId?: string;
  bpm: number;
  durationSec: number;
  loop: boolean;
  hasChoir: boolean;
  mood: string;
  ogg: string;
  mp3: string;
  description: string;
}

export interface MusicManifestData {
  schemaVersion?: string;
  tracks: MusicTrackEntry[];
}

export type SfxCategory =
  | 'ui'
  | 'movement'
  | 'combat'
  | 'hype'
  | 'skill'
  | 'event'
  | string;

export interface SfxCueEntry {
  id: string;
  category: SfxCategory;
  label: string;
  description: string;
  durationSec: number;
  ogg: string;
  mp3: string;
}

export interface SfxManifestData {
  schemaVersion?: string;
  cues: SfxCueEntry[];
}

export interface AudioPrefs {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
}

export interface AudioStateSnapshot extends AudioPrefs {
  unlocked: boolean;
  manifestsLoaded: boolean;
  currentTrackId: string | null;
  playing: boolean;
  musicCount: number;
  sfxCount: number;
}

export interface PlayMusicOptions {
  fadeMs?: number;
  restart?: boolean;
  loop?: boolean;
}

export interface PlaySfxOptions {
  volume?: number;
  pitchJitter?: number;
  playbackRate?: number;
  maxVoices?: number;
  cooldownMs?: number;
}

export interface MusicPlaybackProgress {
  currentTime: number;
  duration: number;
  progress: number;
}

export type AudioListener = (snapshot: AudioStateSnapshot) => void;

const DEFAULT_PREFS: AudioPrefs = {
  masterVolume: 0.85,
  musicVolume: 0.65,
  sfxVolume: 0.85,
  muted: false,
};

export const TITLE_OPEN_MARKET_TRACK_ID = 'mus_title_lobby';
export const TITLE_AFTER_HOURS_TRACK_ID = 'mus_battle_forecast_war';

/**
 * Resolves the main menu soundtrack from the active market session:
 * - Open market hours (`market_session === 'open'`, non-holiday, no Fog of War): `Opening Bell Lounge`
 * - After-hours / weekend / holiday / Fog of War: `After-Hours Fog`
 * Falls back to `isMarketOpenNow(now)` when `marketState` has not finished loading yet.
 */
export function resolveTitleLobbyMusicTrackId(
  marketState?: Pick<
    MarketState,
    'market_session' | 'fog_of_war_active' | 'is_market_holiday'
  > | null,
  now?: Date
): typeof TITLE_OPEN_MARKET_TRACK_ID | typeof TITLE_AFTER_HOURS_TRACK_ID {
  if (marketState) {
    const isOpenSession =
      marketState.market_session === 'open' &&
      !marketState.is_market_holiday &&
      !marketState.fog_of_war_active;
    return isOpenSession ? TITLE_OPEN_MARKET_TRACK_ID : TITLE_AFTER_HOURS_TRACK_ID;
  }
  return isMarketOpenNow(now) ? TITLE_OPEN_MARKET_TRACK_ID : TITLE_AFTER_HOURS_TRACK_ID;
}

const BOOTSTRAP_MUSIC_TRACKS: readonly MusicTrackEntry[] = [
  {
    id: TITLE_OPEN_MARKET_TRACK_ID,
    title: 'Opening Bell Lounge',
    genre: 'Synth-Jazz Trading Floor Groove',
    bpm: 112,
    durationSec: 145.72,
    loop: true,
    hasChoir: false,
    mood: 'Upbeat',
    ogg: 'assets/audio/music/mus_title_lobby.ogg',
    mp3: 'assets/audio/music/mus_title_lobby.mp3',
    description: '',
  },
  {
    id: TITLE_AFTER_HOURS_TRACK_ID,
    title: 'After-Hours Fog',
    genre: 'Moody Neon-Pastel Night Synthwave',
    bpm: 108,
    durationSec: 142.23,
    loop: true,
    hasChoir: true,
    mood: 'Nocturnal',
    ogg: 'assets/audio/music/mus_battle_forecast_war.ogg',
    mp3: 'assets/audio/music/mus_battle_forecast_war.mp3',
    description: '',
  },
];

const BOOTSTRAP_MUSIC_BY_ID = new Map<string, MusicTrackEntry>(
  BOOTSTRAP_MUSIC_TRACKS.map((t) => [t.id, t])
);

const BOOTSTRAP_SFX_CUES: readonly SfxCueEntry[] = [
  {
    id: 'sfx_opening_bell_ring',
    category: 'event',
    label: 'Opening Bell',
    description: '',
    durationSec: 1.5,
    ogg: 'assets/audio/sfx/sfx_opening_bell_ring.ogg',
    mp3: 'assets/audio/sfx/sfx_opening_bell_ring.mp3',
  },
];

const BOOTSTRAP_SFX_BY_ID = new Map<string, SfxCueEntry>(
  BOOTSTRAP_SFX_CUES.map((c) => [c.id, c])
);

const MAP_MUSIC_FALLBACKS: Readonly<Record<string, string>> = {
  small_silicon_strip: 'mus_map_silicon_strip',
  small_data_center_bridges: 'mus_map_data_center_bridges',
  small_garage_startup: 'mus_map_garage_startup',
  small_christmas_village: 'mus_map_christmas_village',
  medium_ipo_trading_floor: 'mus_map_ipo_trading_floor',
  medium_antitrust_canyon: 'mus_map_antitrust_canyon',
  medium_cloud_campus: 'mus_map_cloud_campus',
  medium_polar_express_depot: 'mus_map_polar_express_depot',
  medium_holiday_exchange: 'mus_map_polar_express_depot',
  medium_new_years_2027: 'mus_map_new_years_2027',
  large_wall_street_corridor: 'mus_map_wall_street_corridor',
  large_fab_foundry: 'mus_map_fab_foundry',
  large_metaverse_plaza: 'mus_map_metaverse_plaza',
  large_north_pole: 'mus_map_north_pole',
};

export function resolveMapMusicTrackId(
  mapId: string,
  closingBell = false,
  tracks?: readonly MusicTrackEntry[]
): string {
  if (closingBell) {
    return 'mus_closing_bell';
  }
  const normalized = normalizeMapId(mapId);
  const byMapField = tracks?.find((t) => t.mapId === normalized);
  if (byMapField) {
    return byMapField.id;
  }
  return (
    MAP_MUSIC_FALLBACKS[normalized] ??
    MAP_MUSIC_FALLBACKS[mapId] ??
    `mus_map_${mapId.replace(/^(small|medium|large)_/, '')}`
  );
}

interface MusicDeck {
  index: 0 | 1;
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode | null;
  gain: GainNode | null;
  trackId: string | null;
  currentUrl: string;
  fallbackAttempted: boolean;
  fadeTimer: number | null;
  volumeRafId: number | null;
  onEnded: () => void;
  onError: () => void;
}

interface ActiveSfxVoice {
  cueId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  startedAt: number;
}

type AudioContextConstructor = new () => AudioContext;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function isResumableContextState(state: string): boolean {
  return state === 'suspended' || state === 'interrupted';
}

function detectDirectMusicMode(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  const isIOSDevice =
    /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isSafariWebKit =
    /Safari/i.test(ua) && !/Chrome|CriOS|Chromium|Edg|EdgiOS|Firefox|FxiOS|OPR/i.test(ua);
  const isStandalonePwa =
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  const isMobileTouch =
    maxTouchPoints > 0 && /Android|Mobile|iPhone|iPad|iPod/i.test(ua);

  return isIOSDevice || isSafariWebKit || isStandalonePwa || isMobileTouch;
}

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function safeLoadPrefs(): AudioPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(AUDIO_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    return {
      masterVolume:
        typeof parsed.masterVolume === 'number'
          ? clamp01(parsed.masterVolume)
          : DEFAULT_PREFS.masterVolume,
      musicVolume:
        typeof parsed.musicVolume === 'number'
          ? clamp01(parsed.musicVolume)
          : DEFAULT_PREFS.musicVolume,
      sfxVolume:
        typeof parsed.sfxVolume === 'number'
          ? clamp01(parsed.sfxVolume)
          : DEFAULT_PREFS.sfxVolume,
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : DEFAULT_PREFS.muted,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function safeSavePrefs(prefs: AudioPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function normalizeTracks(raw: unknown): MusicTrackEntry[] {
  if (Array.isArray(raw)) return raw as MusicTrackEntry[];
  if (
    raw &&
    typeof raw === 'object' &&
    Array.isArray((raw as { tracks?: unknown }).tracks)
  ) {
    return (raw as { tracks: MusicTrackEntry[] }).tracks;
  }
  return [];
}

function normalizeCues(raw: unknown): SfxCueEntry[] {
  if (Array.isArray(raw)) return raw as SfxCueEntry[];
  if (raw && typeof raw === 'object') {
    const cuesField = (raw as { cues?: unknown }).cues;
    if (Array.isArray(cuesField)) return cuesField as SfxCueEntry[];
    if (cuesField && typeof cuesField === 'object') {
      return Object.values(cuesField) as SfxCueEntry[];
    }
  }
  return [];
}

export class AudioEngine {
  private readonly useDirectMusic: boolean;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqScratch = new Uint8Array(ANALYSER_FFT_SIZE / 2);

  private decks: [MusicDeck, MusicDeck] | null = null;
  private activeDeckIndex: 0 | 1 = 0;

  private prefs: AudioPrefs = safeLoadPrefs();
  private unlocked = false;
  private unlockListenersBound = false;
  private lifecycleListenersBound = false;
  private readonly handleUnlockGestureBound: () => void;
  private readonly handleForegroundBound: () => void;

  private musicTracks: MusicTrackEntry[] = [];
  private musicById = new Map<string, MusicTrackEntry>();
  private sfxCues: SfxCueEntry[] = [];
  private sfxById = new Map<string, SfxCueEntry>();
  private manifestsLoaded = false;
  private manifestsPromise: Promise<void> | null = null;

  private sfxBuffers = new Map<string, AudioBuffer>();
  private sfxLoading = new Map<string, Promise<AudioBuffer | null>>();
  private activeVoices: ActiveSfxVoice[] = [];
  private lastCuePlayMs = new Map<string, number>();

  private currentTrackId: string | null = null;
  private playing = false;
  private pendingMusic: { id: string; opts: PlayMusicOptions } | null = null;
  private pendingSfx: { cueId: string; opts: PlaySfxOptions; requestedAtMs: number } | null = null;
  private coreSfxPreloaded = false;
  private transitionSeq = 0;

  private listeners = new Set<AudioListener>();

  constructor(options?: AudioEngineOptions) {
    this.useDirectMusic = options?.forceDirectMusic ?? detectDirectMusicMode();
    this.handleUnlockGestureBound = () => {
      void this.unlock();
    };
    this.handleForegroundBound = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      this.recoverOnForeground();
    };
    this.bindUnlockListeners();
    this.bindLifecycleListeners();
  }

  private getMusicEntry(trackId: string): MusicTrackEntry | undefined {
    return this.musicById.get(trackId) ?? BOOTSTRAP_MUSIC_BY_ID.get(trackId);
  }

  private getSfxEntry(cueId: string): SfxCueEntry | undefined {
    return this.sfxById.get(cueId) ?? BOOTSTRAP_SFX_BY_ID.get(cueId);
  }

  // -------------------------------------------------------------------------
  // Public Preference Properties & Controls
  // -------------------------------------------------------------------------

  get masterVolume(): number {
    return this.prefs.masterVolume;
  }

  set masterVolume(value: number) {
    this.setMasterVolume(value);
  }

  get musicVolume(): number {
    return this.prefs.musicVolume;
  }

  set musicVolume(value: number) {
    this.setMusicVolume(value);
  }

  get sfxVolume(): number {
    return this.prefs.sfxVolume;
  }

  set sfxVolume(value: number) {
    this.setSfxVolume(value);
  }

  get muted(): boolean {
    return this.prefs.muted;
  }

  set muted(value: boolean) {
    this.setMuted(value);
  }

  setMasterVolume(value: number): void {
    const next = clamp01(value);
    if (this.prefs.masterVolume === next) return;
    this.prefs = { ...this.prefs, masterVolume: next };
    this.applyGainTargets();
    safeSavePrefs(this.prefs);
    this.emit();
  }

  setMusicVolume(value: number): void {
    const next = clamp01(value);
    if (this.prefs.musicVolume === next) return;
    this.prefs = { ...this.prefs, musicVolume: next };
    this.applyGainTargets();
    safeSavePrefs(this.prefs);
    this.emit();
  }

  setSfxVolume(value: number): void {
    const next = clamp01(value);
    if (this.prefs.sfxVolume === next) return;
    this.prefs = { ...this.prefs, sfxVolume: next };
    this.applyGainTargets();
    safeSavePrefs(this.prefs);
    this.emit();
  }

  setMuted(muted: boolean): void {
    const next = Boolean(muted);
    if (this.prefs.muted === next) return;
    this.prefs = { ...this.prefs, muted: next };
    this.applyGainTargets();
    safeSavePrefs(this.prefs);
    this.emit();
  }

  toggleMute(): boolean {
    this.setMuted(!this.prefs.muted);
    return this.prefs.muted;
  }

  getPrefs(): AudioPrefs {
    return { ...this.prefs };
  }

  // -------------------------------------------------------------------------
  // Manifest Loading, Unlock & Lifecycle Recovery
  // -------------------------------------------------------------------------

  async init(): Promise<void> {
    await this.loadManifests();
  }

  loadManifests(force = false): Promise<void> {
    if (this.manifestsPromise && !force) {
      return this.manifestsPromise;
    }
    this.manifestsPromise = (async () => {
      if (typeof fetch !== 'function') return;
      const [musicRes, sfxRes] = await Promise.allSettled([
        fetch(assetUrl('data/music_manifest.json')).then(async (res) => {
          if (!res.ok) throw new Error(`music_manifest HTTP ${res.status}`);
          return res.json() as Promise<unknown>;
        }),
        fetch(assetUrl('data/sfx_manifest.json')).then(async (res) => {
          if (!res.ok) throw new Error(`sfx_manifest HTTP ${res.status}`);
          return res.json() as Promise<unknown>;
        }),
      ]);

      if (musicRes.status === 'fulfilled') {
        const tracks = normalizeTracks(musicRes.value);
        this.musicTracks = tracks;
        this.musicById.clear();
        for (const t of tracks) {
          this.musicById.set(t.id, t);
        }
      } else {
        console.warn('[AudioEngine] Failed to load music_manifest.json:', musicRes.reason);
      }

      if (sfxRes.status === 'fulfilled') {
        const cues = normalizeCues(sfxRes.value);
        this.sfxCues = cues;
        this.sfxById.clear();
        for (const c of cues) {
          this.sfxById.set(c.id, c);
        }
      } else {
        console.warn('[AudioEngine] Failed to load sfx_manifest.json:', sfxRes.reason);
      }

      this.manifestsLoaded =
        musicRes.status === 'fulfilled' || sfxRes.status === 'fulfilled';
      if (!this.manifestsLoaded) {
        this.manifestsPromise = null;
      }
      this.emit();

      this.warmCoreSfx();

      // If caller queued music before manifests finished loading, kick it off without blocking manifestsPromise.
      if (
        this.pendingMusic &&
        (this.unlocked || this.useDirectMusic) &&
        this.getMusicEntry(this.pendingMusic.id)
      ) {
        const queued = this.pendingMusic;
        this.pendingMusic = null;
        void this.playMusic(queued.id, queued.opts);
      }
    })();

    return this.manifestsPromise;
  }

  private warmCoreSfx(): void {
    if (!this.manifestsLoaded || !this.unlocked || this.coreSfxPreloaded) return;
    this.coreSfxPreloaded = true;
    this.preloadSfx([
      'sfx_opening_bell_ring',
      'sfx_ui_click',
      'sfx_ui_confirm',
      'sfx_unit_select',
      'sfx_ui_draft_pick',
      'sfx_unit_place',
    ]);
  }

  private bindUnlockListeners(): void {
    if (this.unlockListenersBound || typeof window === 'undefined') return;
    this.unlockListenersBound = true;
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    window.addEventListener('pointerdown', this.handleUnlockGestureBound, opts);
    window.addEventListener('touchstart', this.handleUnlockGestureBound, opts);
    window.addEventListener('touchend', this.handleUnlockGestureBound, opts);
    window.addEventListener('click', this.handleUnlockGestureBound, opts);
    window.addEventListener('keydown', this.handleUnlockGestureBound, opts);
  }

  private unbindUnlockListeners(): void {
    if (!this.unlockListenersBound || typeof window === 'undefined') return;
    this.unlockListenersBound = false;
    window.removeEventListener('pointerdown', this.handleUnlockGestureBound, true);
    window.removeEventListener('touchstart', this.handleUnlockGestureBound, true);
    window.removeEventListener('touchend', this.handleUnlockGestureBound, true);
    window.removeEventListener('click', this.handleUnlockGestureBound, true);
    window.removeEventListener('keydown', this.handleUnlockGestureBound, true);
  }

  private bindLifecycleListeners(): void {
    if (this.lifecycleListenersBound || typeof window === 'undefined') return;
    this.lifecycleListenersBound = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleForegroundBound);
    }
    window.addEventListener('pageshow', this.handleForegroundBound);
  }

  private unbindLifecycleListeners(): void {
    if (!this.lifecycleListenersBound || typeof window === 'undefined') return;
    this.lifecycleListenersBound = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleForegroundBound);
    }
    window.removeEventListener('pageshow', this.handleForegroundBound);
  }

  private recoverOnForeground(): void {
    if (this.ctx && isResumableContextState(this.ctx.state)) {
      void this.ctx
        .resume()
        .then(() => {
          if (this.ctx && this.ctx.state === 'running') {
            this.unlocked = true;
            this.applyGainTargets(true);
            this.emit();
          }
        })
        .catch(() => {});
    }
    if (this.playing && this.decks) {
      const active = this.decks[this.activeDeckIndex];
      if (active.trackId && active.audio.paused) {
        const retryTrackId = active.trackId;
        void active.audio.play().catch(() => {
          this.playing = false;
          this.pendingMusic = { id: retryTrackId, opts: { fadeMs: 250 } };
          this.bindUnlockListeners();
          this.emit();
        });
      }
    }
  }

  async unlock(): Promise<boolean> {
    // CRITICAL iOS FIX: start any queued pendingMusic synchronously BEFORE awaiting ctx.resume()
    // so Safari / standalone iOS PWAs keep transient user activation for HTMLAudioElement.play().
    let pendingPlay: Promise<void> | null = null;
    if (this.pendingMusic && this.getMusicEntry(this.pendingMusic.id)) {
      const queued = this.pendingMusic;
      this.pendingMusic = null;
      pendingPlay = this.playMusic(queued.id, queued.opts);
    }

    const ctx = this.ensureGraph();
    if (!ctx) {
      if (pendingPlay) await pendingPlay;
      return this.useDirectMusic && Boolean(this.decks);
    }

    if (isResumableContextState(ctx.state)) {
      try {
        await ctx.resume();
      } catch {
        // Still waiting for a valid user gesture in strict browsers.
      }
    }

    if (pendingPlay) {
      await pendingPlay;
    }

    if (ctx.state === 'running') {
      this.unlocked = true;
      this.applyGainTargets(true);
      if (!this.manifestsPromise) {
        void this.loadManifests();
      }
      if (this.pendingSfx) {
        const queuedSfx = this.pendingSfx;
        this.pendingSfx = null;
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (nowMs - queuedSfx.requestedAtMs <= 2500) {
          this.playSfx(queuedSfx.cueId, queuedSfx.opts);
        }
      }
      // Keep unlock listeners bound if music is still pending (e.g. manifests not loaded yet or play rejected)
      if (!this.pendingMusic) {
        this.unbindUnlockListeners();
      }
      this.warmCoreSfx();
      this.emit();
      return true;
    }

    this.bindUnlockListeners();
    return false;
  }

  // -------------------------------------------------------------------------
  // Web Audio Graph & Deck Setup
  // -------------------------------------------------------------------------

  private ensureDirectDeck(): MusicDeck | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.decks) {
      this.decks = [
        this.createDeck(0, null, null),
        this.createDeck(1, null, null),
      ];
    }
    return this.decks[0];
  }

  private ensureGraph(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;

    const ctx = new Ctor();
    const masterGain = ctx.createGain();
    const musicGain = ctx.createGain();
    const sfxGain = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = ANALYSER_FFT_SIZE;
    analyser.smoothingTimeConstant = 0.78;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -12;

    musicGain.connect(masterGain);
    sfxGain.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.musicGain = musicGain;
    this.sfxGain = sfxGain;
    this.analyser = analyser;
    this.freqScratch = new Uint8Array(analyser.frequencyBinCount);

    if (!this.decks) {
      this.decks = [
        this.createDeck(0, this.useDirectMusic ? null : ctx, this.useDirectMusic ? null : musicGain),
        this.createDeck(1, this.useDirectMusic ? null : ctx, this.useDirectMusic ? null : musicGain),
      ];
    }

    this.applyGainTargets(true);
    this.unlocked = ctx.state === 'running';
    return ctx;
  }

  private createDeck(
    index: 0 | 1,
    ctx: AudioContext | null,
    dest: GainNode | null
  ): MusicDeck {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.loop = true;
    audio.setAttribute?.('playsinline', 'true');
    audio.setAttribute?.('webkit-playsinline', 'true');

    let source: MediaElementAudioSourceNode | null = null;
    let gain: GainNode | null = null;

    if (ctx && dest && !this.useDirectMusic) {
      audio.crossOrigin = 'anonymous';
      source = ctx.createMediaElementSource(audio);
      gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      source.connect(gain);
      gain.connect(dest);
    } else {
      this.applyDirectDeckVolume(audio, 1);
    }

    const deck: MusicDeck = {
      index,
      audio,
      source,
      gain,
      trackId: null,
      currentUrl: '',
      fallbackAttempted: false,
      fadeTimer: null,
      volumeRafId: null,
      onEnded: () => {
        if (this.activeDeckIndex !== deck.index) return;
        if (!deck.audio.loop) {
          this.playing = false;
          this.emit();
        }
      },
      onError: () => {
        // Fallback retries are coordinated exclusively inside playMusic() to avoid double-load races.
        if (deck.trackId && this.activeDeckIndex === deck.index) {
          console.warn(`[AudioEngine] Deck media error for "${deck.trackId}"`);
        }
      },
    };

    audio.addEventListener('ended', deck.onEnded);
    audio.addEventListener('error', deck.onError);
    return deck;
  }

  private applyDirectDeckVolume(audio: HTMLAudioElement, deckScale: number): void {
    audio.muted =
      this.prefs.muted || this.prefs.masterVolume <= 0 || this.prefs.musicVolume <= 0;
    try {
      audio.volume = clamp01(this.prefs.masterVolume * this.prefs.musicVolume * deckScale);
    } catch {
      // Read-only on iOS Safari; muted flag controls silence cleanly.
    }
  }

  private applyGainTargets(immediate = false): void {
    if (this.ctx && this.masterGain && this.musicGain && this.sfxGain) {
      const now = this.ctx.currentTime;
      const masterTarget = this.prefs.muted ? 0 : this.prefs.masterVolume;
      const musicTarget = this.prefs.musicVolume;
      const sfxTarget = this.prefs.sfxVolume;

      this.masterGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.cancelScheduledValues(now);
      this.sfxGain.gain.cancelScheduledValues(now);

      if (immediate) {
        this.masterGain.gain.setValueAtTime(masterTarget, now);
        this.musicGain.gain.setValueAtTime(musicTarget, now);
        this.sfxGain.gain.setValueAtTime(sfxTarget, now);
      } else {
        this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.015);
        this.musicGain.gain.setTargetAtTime(musicTarget, now, 0.015);
        this.sfxGain.gain.setTargetAtTime(sfxTarget, now, 0.015);
      }
    }

    if (this.useDirectMusic && this.decks) {
      this.applyDirectDeckVolume(this.decks[this.activeDeckIndex].audio, this.playing ? 1 : 0);
    }
  }

  private pickMediaUrl(entry: { ogg: string; mp3: string }): string {
    // Prefer MP3 universally for instant WebKit/iOS/Android/Desktop compatibility with zero retry loss.
    if (entry.mp3) {
      return assetUrl(entry.mp3);
    }
    return assetUrl(entry.ogg);
  }

  private pickFallbackMediaUrl(
    entry: { ogg: string; mp3: string },
    primaryUrl: string
  ): string | null {
    const mp3Url = entry.mp3 ? assetUrl(entry.mp3) : '';
    const oggUrl = entry.ogg ? assetUrl(entry.ogg) : '';
    if (oggUrl && primaryUrl !== oggUrl) return oggUrl;
    if (mp3Url && primaryUrl !== mp3Url) return mp3Url;
    return null;
  }

  private clearDeckTimer(deck: MusicDeck): void {
    if (deck.fadeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(deck.fadeTimer);
      deck.fadeTimer = null;
    }
    if (deck.volumeRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(deck.volumeRafId);
      deck.volumeRafId = null;
    }
  }

  // -------------------------------------------------------------------------
  // Music Streaming & Crossfading
  // -------------------------------------------------------------------------

  private async playMusicDirect(
    trackId: string,
    track: MusicTrackEntry,
    opts: PlayMusicOptions
  ): Promise<void> {
    const deck = this.ensureDirectDeck();
    if (!deck) {
      this.transitionSeq++;
      this.currentTrackId = trackId;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
      return;
    }

    const loop = opts.loop ?? track.loop;
    const restart = opts.restart ?? false;

    if (
      !restart &&
      deck.trackId === trackId &&
      this.playing &&
      !deck.audio.paused
    ) {
      deck.audio.loop = loop;
      return;
    }

    const seq = ++this.transitionSeq;
    this.clearDeckTimer(deck);

    // Kick off AudioContext resume purely in the background for SFX without gating HTMLAudioElement.
    if (this.ctx && isResumableContextState(this.ctx.state)) {
      void this.ctx.resume().catch(() => {});
    }

    const primaryUrl = this.pickMediaUrl(track);
    const fallbackUrl = this.pickFallbackMediaUrl(track, primaryUrl);
    const isSameSource = deck.currentUrl === primaryUrl && Boolean(deck.audio.src);

    deck.trackId = trackId;
    deck.fallbackAttempted = !fallbackUrl;
    deck.audio.loop = loop;

    if (isSameSource) {
      try {
        if (deck.audio.readyState >= 1) {
          deck.audio.currentTime = 0;
        }
      } catch {
        // Ignore seek errors while metadata loads.
      }
    } else {
      deck.currentUrl = primaryUrl;
      deck.audio.src = primaryUrl;
      deck.audio.load();
    }

    this.applyDirectDeckVolume(deck.audio, 1);

    this.activeDeckIndex = 0;
    this.currentTrackId = trackId;
    this.pendingMusic = null;
    this.playing = true;
    this.emit();

    const silenceSupersededDeck = (): void => {
      this.clearDeckTimer(deck);
      try {
        deck.audio.pause();
      } catch {
        // Ignore cleanup errors.
      }
    };

    try {
      await deck.audio.play();
      if (seq !== this.transitionSeq) {
        silenceSupersededDeck();
        return;
      }
      if (!this.pendingMusic) {
        this.unbindUnlockListeners();
      }
      this.warmCoreSfx();
    } catch (err) {
      if (seq !== this.transitionSeq) {
        silenceSupersededDeck();
        return;
      }
      const errName =
        err && typeof err === 'object' && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      const isNonCodecError = errName === 'NotAllowedError' || errName === 'AbortError';
      if (!isNonCodecError && !deck.fallbackAttempted && fallbackUrl) {
        deck.fallbackAttempted = true;
        deck.currentUrl = fallbackUrl;
        deck.audio.src = fallbackUrl;
        deck.audio.load();
        try {
          await deck.audio.play();
          if (seq !== this.transitionSeq) {
            silenceSupersededDeck();
            return;
          }
          if (!this.pendingMusic) {
            this.unbindUnlockListeners();
          }
          this.warmCoreSfx();
          return;
        } catch {
          if (seq !== this.transitionSeq) {
            silenceSupersededDeck();
            return;
          }
        }
      }
      this.playing = false;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
    }
  }

  async playMusic(trackId: string, opts: PlayMusicOptions = {}): Promise<void> {
    if (!this.manifestsPromise) {
      void this.loadManifests();
    }
    const track = this.getMusicEntry(trackId);
    if (!track) {
      this.transitionSeq++;
      this.currentTrackId = trackId;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
      return;
    }

    if (this.useDirectMusic) {
      await this.playMusicDirect(trackId, track, opts);
      return;
    }

    const ctx = this.ensureGraph();
    if (!ctx || !this.decks) {
      this.transitionSeq++;
      this.currentTrackId = trackId;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
      return;
    }

    const fadeMs = Math.max(0, opts.fadeMs ?? DEFAULT_CROSSFADE_MS);
    const fadeSec = fadeMs / 1000;
    const loop = opts.loop ?? track.loop;
    const restart = opts.restart ?? false;

    const currentDeck = this.decks[this.activeDeckIndex];
    if (
      ctx.state === 'running' &&
      !restart &&
      currentDeck.trackId === trackId &&
      this.playing &&
      !currentDeck.audio.paused
    ) {
      currentDeck.audio.loop = loop;
      return;
    }

    const seq = ++this.transitionSeq;

    // Kick off AudioContext resume without awaiting before nextDeck.audio.play()
    // so browsers preserve synchronous transient user activation.
    const resumePromise = isResumableContextState(ctx.state)
      ? ctx.resume().catch(() => {})
      : Promise.resolve();

    const nextIndex: 0 | 1 = this.activeDeckIndex === 0 ? 1 : 0;
    const nextDeck = this.decks[nextIndex];

    this.clearDeckTimer(currentDeck);
    this.clearDeckTimer(nextDeck);

    const now = ctx.currentTime;

    // Fade out previous deck cleanly if active.
    if (currentDeck.trackId && !currentDeck.audio.paused && fadeSec > 0 && currentDeck.gain) {
      const startGain = currentDeck.gain.gain.value;
      currentDeck.gain.gain.cancelScheduledValues(now);
      currentDeck.gain.gain.setValueAtTime(startGain, now);
      currentDeck.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
      const deckToStop = currentDeck;
      currentDeck.fadeTimer = window.setTimeout(() => {
        if (this.activeDeckIndex !== deckToStop.index) {
          deckToStop.audio.pause();
          try {
            if (deckToStop.audio.readyState >= 1) deckToStop.audio.currentTime = 0;
          } catch {
            // Ignore seek errors on unloaded deck.
          }
        }
        deckToStop.fadeTimer = null;
      }, fadeMs + 60);
    } else if (currentDeck !== nextDeck) {
      if (currentDeck.gain) {
        currentDeck.gain.gain.cancelScheduledValues(now);
        currentDeck.gain.gain.setValueAtTime(0, now);
      }
      currentDeck.audio.pause();
      try {
        if (currentDeck.audio.readyState >= 1) currentDeck.audio.currentTime = 0;
      } catch {
        // Ignore seek errors on unloaded deck.
      }
    }

    // Prepare incoming deck (do NOT set currentTime = 0 right before load() on a new src).
    const primaryUrl = this.pickMediaUrl(track);
    const fallbackUrl = this.pickFallbackMediaUrl(track, primaryUrl);
    const isSameSource = nextDeck.currentUrl === primaryUrl && Boolean(nextDeck.audio.src);

    nextDeck.trackId = trackId;
    nextDeck.fallbackAttempted = !fallbackUrl;
    nextDeck.audio.loop = loop;
    if (isSameSource) {
      try {
        if (nextDeck.audio.readyState >= 1) nextDeck.audio.currentTime = 0;
      } catch {
        // Ignore seek errors.
      }
    } else {
      nextDeck.currentUrl = primaryUrl;
      nextDeck.audio.src = primaryUrl;
      nextDeck.audio.load();
    }

    if (nextDeck.gain) {
      nextDeck.gain.gain.cancelScheduledValues(now);
      if (fadeSec > 0) {
        nextDeck.gain.gain.setValueAtTime(0.0001, now);
        nextDeck.gain.gain.linearRampToValueAtTime(1, now + fadeSec);
      } else {
        nextDeck.gain.gain.setValueAtTime(1, now);
      }
    }

    this.activeDeckIndex = nextIndex;
    this.currentTrackId = trackId;
    this.pendingMusic = null;
    this.playing = true;
    this.emit();

    const silenceSupersededDeck = (deck: MusicDeck): void => {
      this.clearDeckTimer(deck);
      try {
        if (this.ctx && deck.gain) {
          const t = this.ctx.currentTime;
          deck.gain.gain.cancelScheduledValues(t);
          deck.gain.gain.setValueAtTime(0, t);
        }
        deck.audio.pause();
        if (deck.audio.readyState >= 1) deck.audio.currentTime = 0;
      } catch {
        // Ignore cleanup errors on superseded deck.
      }
    };

    // Invoke audio.play() synchronously inside the user gesture turn before awaiting resumePromise.
    const playPromise = nextDeck.audio.play();
    // Attach a no-op rejection handler while awaiting resumePromise so early rejections never surface as unhandled.
    playPromise.catch(() => {});

    await resumePromise;
    if (seq !== this.transitionSeq || !this.decks || this.ctx !== ctx) {
      silenceSupersededDeck(nextDeck);
      return;
    }

    if (ctx.state !== 'running') {
      silenceSupersededDeck(nextDeck);
      this.playing = false;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
      return;
    }

    this.unlocked = true;
    this.applyGainTargets(true);

    try {
      await playPromise;
      if (seq !== this.transitionSeq) {
        silenceSupersededDeck(nextDeck);
        return;
      }
      if (!this.pendingMusic) {
        this.unbindUnlockListeners();
      }
      this.warmCoreSfx();
    } catch (err) {
      if (seq !== this.transitionSeq) {
        silenceSupersededDeck(nextDeck);
        return;
      }
      const errName =
        err && typeof err === 'object' && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      const isNonCodecError = errName === 'NotAllowedError' || errName === 'AbortError';
      // Fallback to alternate codec (.ogg) once if playback failed due to a codec/media error.
      if (!isNonCodecError && !nextDeck.fallbackAttempted && fallbackUrl) {
        nextDeck.fallbackAttempted = true;
        nextDeck.currentUrl = fallbackUrl;
        nextDeck.audio.src = fallbackUrl;
        nextDeck.audio.load();
        try {
          await nextDeck.audio.play();
          if (seq !== this.transitionSeq) {
            silenceSupersededDeck(nextDeck);
            return;
          }
          if (!this.pendingMusic) {
            this.unbindUnlockListeners();
          }
          this.warmCoreSfx();
          return;
        } catch {
          if (seq !== this.transitionSeq) {
            silenceSupersededDeck(nextDeck);
            return;
          }
          // Queue for unlock retry below.
        }
      }
      this.playing = false;
      this.pendingMusic = { id: trackId, opts };
      this.bindUnlockListeners();
      this.emit();
    }
  }

  async playMapMusic(
    mapId: string,
    _fogOfWar = false,
    closingBell = false,
    fadeMs = DEFAULT_CROSSFADE_MS
  ): Promise<void> {
    const resolvedId = resolveMapMusicTrackId(mapId, closingBell, this.musicTracks);
    if (this.getMusicEntry(resolvedId) || !this.manifestsLoaded) {
      await this.playMusic(resolvedId, { fadeMs });
      return;
    }

    await this.playMusic('mus_title_lobby', { fadeMs });
  }

  stopMusic(fadeMs = DEFAULT_STOP_FADE_MS): void {
    this.pendingMusic = null;
    this.transitionSeq++;
    this.playing = false;

    if (!this.decks) {
      this.emit();
      return;
    }

    const clampedMs = Math.max(0, fadeMs);
    const fadeSec = clampedMs / 1000;
    const now = this.ctx?.currentTime ?? 0;

    for (const deck of this.decks) {
      this.clearDeckTimer(deck);
      if (deck.audio.paused) {
        if (deck.gain && this.ctx) {
          deck.gain.gain.cancelScheduledValues(now);
          deck.gain.gain.setValueAtTime(0, now);
        }
        continue;
      }
      if (deck.gain && this.ctx && fadeSec > 0) {
        const startGain = deck.gain.gain.value;
        deck.gain.gain.cancelScheduledValues(now);
        deck.gain.gain.setValueAtTime(startGain, now);
        deck.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
        deck.fadeTimer = window.setTimeout(() => {
          deck.audio.pause();
          try {
            if (deck.audio.readyState >= 1) deck.audio.currentTime = 0;
          } catch {
            // Ignore.
          }
          deck.fadeTimer = null;
        }, clampedMs + 50);
      } else {
        if (deck.gain && this.ctx) {
          deck.gain.gain.cancelScheduledValues(now);
          deck.gain.gain.setValueAtTime(0, now);
        }
        deck.audio.pause();
        try {
          if (deck.audio.readyState >= 1) deck.audio.currentTime = 0;
        } catch {
          // Ignore.
        }
      }
    }

    this.emit();
  }

  // -------------------------------------------------------------------------
  // Lazy SFX Decoding & Polyphony Pooling
  // -------------------------------------------------------------------------

  private async decodeSfxUrl(ctx: AudioContext, url: string): Promise<AudioBuffer> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`SFX fetch failed (${res.status}): ${url}`);
    }
    const buf = await res.arrayBuffer();
    // Copy buffer defensively so retries never encounter detached ArrayBuffers.
    return ctx.decodeAudioData(buf.slice(0));
  }

  async loadSfxBuffer(cueId: string): Promise<AudioBuffer | null> {
    const cached = this.sfxBuffers.get(cueId);
    if (cached) return cached;

    const inflight = this.sfxLoading.get(cueId);
    if (inflight) return inflight;

    const cue = this.getSfxEntry(cueId);
    const ctx = this.ensureGraph();
    if (!cue || !ctx || typeof fetch !== 'function') return null;

    const promise = (async (): Promise<AudioBuffer | null> => {
      const primaryUrl = this.pickMediaUrl(cue);
      const fallbackUrl = this.pickFallbackMediaUrl(cue, primaryUrl);

      try {
        const buffer = await this.decodeSfxUrl(ctx, primaryUrl);
        this.sfxBuffers.set(cueId, buffer);
        return buffer;
      } catch {
        if (!fallbackUrl) return null;
        try {
          const buffer = await this.decodeSfxUrl(ctx, fallbackUrl);
          this.sfxBuffers.set(cueId, buffer);
          return buffer;
        } catch (err) {
          console.warn(`[AudioEngine] Failed to decode SFX "${cueId}":`, err);
          return null;
        }
      } finally {
        this.sfxLoading.delete(cueId);
      }
    })();

    this.sfxLoading.set(cueId, promise);
    return promise;
  }

  preloadSfx(cueIds: string[]): void {
    for (const id of cueIds) {
      void this.loadSfxBuffer(id);
    }
  }

  preloadSfxCategory(category: SfxCategory): void {
    for (const cue of this.sfxCues) {
      if (cue.category === category) {
        void this.loadSfxBuffer(cue.id);
      }
    }
  }

  playSfx(cueId: string, opts: PlaySfxOptions = {}): void {
    if (this.prefs.muted || this.prefs.masterVolume <= 0 || this.prefs.sfxVolume <= 0) {
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cooldownMs = opts.cooldownMs ?? (cueId === 'sfx_ui_hover' ? 40 : 0);
    if (cooldownMs > 0) {
      const prev = this.lastCuePlayMs.get(cueId) ?? -Infinity;
      if (nowMs - prev < cooldownMs) return;
    }
    this.lastCuePlayMs.set(cueId, nowMs);

    const ctx = this.ensureGraph();
    if (!ctx || !this.sfxGain) return;

    if (ctx.state !== 'running') {
      if (isResumableContextState(ctx.state)) {
        if (cueId !== 'sfx_ui_hover') {
          this.pendingSfx = { cueId, opts, requestedAtMs: nowMs };
        }
        this.bindUnlockListeners();
        void ctx
          .resume()
          .then(() => {
            if (this.ctx === ctx && ctx.state === 'running') {
              this.unlocked = true;
              this.applyGainTargets(true);
              if (!this.pendingMusic) {
                this.unbindUnlockListeners();
              }
              this.warmCoreSfx();
              if (this.pendingSfx) {
                const queued = this.pendingSfx;
                this.pendingSfx = null;
                const elapsed =
                  (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
                  queued.requestedAtMs;
                if (elapsed <= 2500) {
                  this.playSfx(queued.cueId, queued.opts);
                }
              }
              this.emit();
            }
          })
          .catch(() => {});
      }
      return;
    }

    const cached = this.sfxBuffers.get(cueId);
    if (cached) {
      this.spawnSfxVoice(cueId, cached, ctx, this.sfxGain, opts);
      return;
    }

    const maxLazyLatencyMs = cueId === 'sfx_ui_hover' ? 200 : 4500;
    const finishLazyPlay = (buf: AudioBuffer | null): void => {
      if (!buf || !this.ctx || !this.sfxGain || this.prefs.muted) return;
      if (this.ctx.state !== 'running') return;
      const elapsedMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - nowMs;
      if (elapsedMs > maxLazyLatencyMs) return;
      this.spawnSfxVoice(cueId, buf, this.ctx, this.sfxGain, opts);
    };

    // Bootstrap cues can load immediately even before manifests finish downloading.
    if (!this.manifestsLoaded && !BOOTSTRAP_SFX_BY_ID.has(cueId)) {
      void this.loadManifests()
        .then(() => this.loadSfxBuffer(cueId))
        .then(finishLazyPlay);
      return;
    }

    void this.loadSfxBuffer(cueId).then(finishLazyPlay);
  }

  private spawnSfxVoice(
    cueId: string,
    buffer: AudioBuffer,
    ctx: AudioContext,
    dest: GainNode,
    opts: PlaySfxOptions
  ): void {
    const maxForCue = Math.max(1, opts.maxVoices ?? DEFAULT_MAX_VOICES_PER_CUE);

    // Enforce per-cue polyphony cap (steal oldest voice of this cue).
    const sameCue = this.activeVoices.filter((v) => v.cueId === cueId);
    if (sameCue.length >= maxForCue) {
      const oldest = sameCue[0];
      this.stopVoice(oldest);
    }

    // Enforce global voice pool cap.
    if (this.activeVoices.length >= MAX_TOTAL_SFX_VOICES) {
      this.stopVoice(this.activeVoices[0]);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const baseRate = opts.playbackRate ?? 1;
    const jitter = Math.max(0, opts.pitchJitter ?? 0);
    const jitterOffset = jitter > 0 ? (Math.random() * 2 - 1) * jitter : 0;
    source.playbackRate.value = Math.max(0.25, Math.min(4, baseRate * (1 + jitterOffset)));

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(clamp01(opts.volume ?? 1), ctx.currentTime);

    source.connect(voiceGain);
    voiceGain.connect(dest);

    const voice: ActiveSfxVoice = {
      cueId,
      source,
      gain: voiceGain,
      startedAt: ctx.currentTime,
    };

    this.activeVoices.push(voice);
    source.onended = () => {
      const idx = this.activeVoices.indexOf(voice);
      if (idx !== -1) this.activeVoices.splice(idx, 1);
      try {
        source.disconnect();
        voiceGain.disconnect();
      } catch {
        // Already disconnected.
      }
    };

    try {
      source.start(0);
    } catch {
      const idx = this.activeVoices.indexOf(voice);
      if (idx !== -1) this.activeVoices.splice(idx, 1);
    }
  }

  private stopVoice(voice: ActiveSfxVoice, immediate = false): void {
    const idx = this.activeVoices.indexOf(voice);
    if (idx !== -1) this.activeVoices.splice(idx, 1);
    voice.source.onended = null;
    try {
      const ctx = this.ctx;
      if (!immediate && ctx && ctx.state === 'running') {
        const now = ctx.currentTime;
        const rampSec = 0.008;
        voice.gain.gain.cancelScheduledValues(now);
        voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
        voice.gain.gain.linearRampToValueAtTime(0, now + rampSec);
        voice.source.onended = () => {
          try {
            voice.source.disconnect();
            voice.gain.disconnect();
          } catch {
            // Already disconnected.
          }
        };
        voice.source.stop(now + rampSec + 0.002);
        return;
      }
      voice.source.stop();
      voice.source.disconnect();
      voice.gain.disconnect();
    } catch {
      // Node may already have stopped.
    }
  }

  // -------------------------------------------------------------------------
  // Jukebox, Visualizer & Subscriptions
  // -------------------------------------------------------------------------

  getMusicTracks(): MusicTrackEntry[] {
    return [...this.musicTracks];
  }

  getSfxCues(): SfxCueEntry[] {
    return [...this.sfxCues];
  }

  getCurrentTrackId(): string | null {
    return this.currentTrackId;
  }

  getCurrentTrack(): MusicTrackEntry | null {
    return this.currentTrackId ? (this.getMusicEntry(this.currentTrackId) ?? null) : null;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  getPlaybackProgress(): MusicPlaybackProgress {
    if (!this.decks) return { currentTime: 0, duration: 0, progress: 0 };
    const deck = this.decks[this.activeDeckIndex];
    const duration = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
    const currentTime = Number.isFinite(deck.audio.currentTime) ? deck.audio.currentTime : 0;
    return {
      currentTime,
      duration,
      progress: duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0,
    };
  }

  getFrequencyData(target?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    if (this.useDirectMusic) {
      const len = target?.length ?? this.freqScratch.length;
      const out = target ?? this.freqScratch;
      if (!this.playing || this.prefs.muted) {
        out.fill(0);
        return out;
      }
      const deck = this.decks?.[this.activeDeckIndex];
      const t = deck && Number.isFinite(deck.audio.currentTime) ? deck.audio.currentTime : 0;
      const bpm = this.getCurrentTrack()?.bpm ?? 116;
      const beat = t * (bpm / 60);
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(beat * Math.PI * 2), 2);
      const level = this.prefs.masterVolume * this.prefs.musicVolume;
      for (let i = 0; i < len; i++) {
        const binNorm = i / Math.max(1, len - 1);
        const bassEnv = Math.exp(-binNorm * 3.1);
        const wave = 0.55 + 0.45 * Math.sin(beat * Math.PI * 1.5 + i * 0.47);
        const shimmer = 0.5 + 0.5 * Math.cos(t * 7.3 + i * 0.91);
        const val = (0.18 + bassEnv * 0.62 * pulse + 0.28 * wave * shimmer) * level;
        out[i] = Math.max(0, Math.min(255, Math.round(val * 255)));
      }
      return out;
    }

    if (!this.analyser) {
      const out = target ?? new Uint8Array(ANALYSER_FFT_SIZE / 2);
      out.fill(0);
      return out;
    }
    const buf =
      target && target.length === this.analyser.frequencyBinCount
        ? target
        : this.freqScratch;
    this.analyser.getByteFrequencyData(buf);
    return buf;
  }

  getStateSnapshot(): AudioStateSnapshot {
    return {
      ...this.prefs,
      unlocked: this.unlocked,
      manifestsLoaded: this.manifestsLoaded,
      currentTrackId: this.currentTrackId,
      playing: this.playing,
      musicCount: this.musicTracks.length,
      sfxCount: this.sfxCues.length,
    };
  }

  subscribe(cb: AudioListener): () => void {
    this.listeners.add(cb);
    cb(this.getStateSnapshot());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit(): void {
    const snap = this.getStateSnapshot();
    if (typeof window !== 'undefined') {
      (window as unknown as { __NASDAQIA_AUDIO_STATE__?: unknown }).__NASDAQIA_AUDIO_STATE__ = {
        ...snap,
        currentTrackTitle: this.getCurrentTrack()?.title ?? null,
        directMusic: this.useDirectMusic,
      };
    }
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch (err) {
        console.error('[AudioEngine] Subscriber error:', err);
      }
    }
  }

  dispose(): void {
    this.stopMusic(0);
    this.pendingSfx = null;
    this.coreSfxPreloaded = false;
    this.unbindUnlockListeners();
    this.unbindLifecycleListeners();
    for (const voice of [...this.activeVoices]) {
      this.stopVoice(voice, true);
    }
    this.sfxBuffers.clear();
    this.sfxLoading.clear();
    this.lastCuePlayMs.clear();
    if (this.decks) {
      for (const deck of this.decks) {
        this.clearDeckTimer(deck);
        deck.audio.removeEventListener('ended', deck.onEnded);
        deck.audio.removeEventListener('error', deck.onError);
        try {
          deck.audio.pause();
          deck.audio.removeAttribute('src');
          deck.audio.load();
        } catch {
          // Ignore.
        }
        try {
          deck.source?.disconnect();
          deck.gain?.disconnect();
        } catch {
          // Ignore.
        }
      }
      this.decks = null;
    }
    try {
      this.masterGain?.disconnect();
      this.musicGain?.disconnect();
      this.sfxGain?.disconnect();
      this.analyser?.disconnect();
    } catch {
      // Ignore.
    }
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.analyser = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.unlocked = false;
    this.listeners.clear();
  }
}

export const audioEngine = new AudioEngine();
export default audioEngine;
