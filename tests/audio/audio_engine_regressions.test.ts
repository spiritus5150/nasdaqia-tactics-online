import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../src/audio/AudioEngine';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

interface MockGainNode {
  gain: MockAudioParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockBufferSourceNode {
  buffer: unknown;
  playbackRate: { value: number };
  onended: (() => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

interface MockAudioElement {
  src: string;
  loop: boolean;
  muted: boolean;
  volume: number;
  readyState: number;
  paused: boolean;
  currentTime: number;
  duration: number;
  crossOrigin: string;
  preload: string;
  load: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
  canPlayType: ReturnType<typeof vi.fn>;
  setAttribute: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  removeAttribute: ReturnType<typeof vi.fn>;
}

function makeGainNode(): MockGainNode {
  return {
    gain: {
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
}

function makeAudioElement(playImpl?: () => Promise<void>): MockAudioElement {
  const el: MockAudioElement = {
    src: '',
    loop: false,
    muted: false,
    volume: 1,
    readyState: 1,
    paused: true,
    currentTime: 0,
    duration: 120,
    crossOrigin: '',
    preload: 'auto',
    load: vi.fn(),
    pause: vi.fn(() => {
      el.paused = true;
    }),
    play: vi.fn(async () => {
      el.paused = false;
      if (playImpl) return playImpl();
    }),
    canPlayType: vi.fn((mime: string) => (mime.includes('ogg') ? 'probably' : 'maybe')),
    setAttribute: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') el.src = '';
    }),
  };
  return el;
}

function installWebAudioMocks(initialState: 'running' | 'suspended' = 'running') {
  const createdElements: MockAudioElement[] = [];
  const createdSources: MockBufferSourceNode[] = [];
  const createdGains: MockGainNode[] = [];

  const mockCtx = {
    state: initialState as 'running' | 'suspended' | 'closed',
    currentTime: 10,
    destination: {},
    resume: vi.fn(async () => {
      mockCtx.state = 'running';
    }),
    close: vi.fn(async () => {
      mockCtx.state = 'closed';
    }),
    createGain: vi.fn(() => {
      const g = makeGainNode();
      createdGains.push(g);
      return g;
    }),
    createAnalyser: vi.fn(() => ({
      fftSize: 128,
      smoothingTimeConstant: 0.78,
      frequencyBinCount: 64,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getByteFrequencyData: vi.fn(),
    })),
    createMediaElementSource: vi.fn(() => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createBufferSource: vi.fn(() => {
      const src: MockBufferSourceNode = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      createdSources.push(src);
      return src;
    }),
    decodeAudioData: vi.fn(async () => ({ duration: 0.25 })),
  };

  class MockAudioContext {
    constructor() {
      return mockCtx as unknown as MockAudioContext;
    }
  }

  class MockHTMLAudio {
    constructor() {
      const el = makeAudioElement();
      createdElements.push(el);
      return el as unknown as MockHTMLAudio;
    }
  }

  const fakeWindow = {
    AudioContext: MockAudioContext,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { Audio: unknown }).Audio = MockHTMLAudio;

  return { mockCtx, createdElements, createdSources, createdGains };
}

function makeManifestFetch(options?: { failBoth?: boolean; delayMs?: number }) {
  const musicPayload = {
    tracks: [
      {
        id: 'mus_a',
        title: 'Track A',
        loop: true,
        durationSec: 120,
        ogg: 'assets/audio/music/a.ogg',
        mp3: 'assets/audio/music/a.mp3',
      },
      {
        id: 'mus_b',
        title: 'Track B',
        loop: true,
        durationSec: 120,
        ogg: 'assets/audio/music/b.ogg',
        mp3: 'assets/audio/music/b.mp3',
      },
    ],
  };
  const sfxPayload = {
    cues: [
      {
        id: 'sfx_ui_click',
        title: 'Click',
        ogg: 'assets/audio/sfx/click.ogg',
        mp3: 'assets/audio/sfx/click.mp3',
      },
    ],
  };

  return vi.fn(async (url: string) => {
    if (options?.delayMs) {
      await new Promise((r) => setTimeout(r, options.delayMs));
    }
    if (options?.failBoth) {
      throw new Error('offline');
    }
    if (url.includes('music_manifest.json')) {
      return { ok: true, status: 200, json: async () => musicPayload };
    }
    if (url.includes('sfx_manifest.json')) {
      return { ok: true, status: 200, json: async () => sfxPayload };
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(16),
    };
  });
}

describe('AudioEngine v1.16.0 regressions (RB-17, RB-18, RB-19)', () => {
  const originalWindow = globalThis.window;
  const originalAudio = globalThis.Audio;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
    (globalThis as unknown as { Audio: unknown }).Audio = originalAudio;
    (globalThis as unknown as { fetch: unknown }).fetch = originalFetch;
  });

  it('RB-17: cancels superseded playMusic deck if stopMusic() is called while audio.play() is pending', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();

    let resolvePlay!: () => void;
    // Trigger graph creation via unlock so decks exist
    await engine.unlock();
    const deck1 = createdElements[1];
    deck1.play.mockImplementationOnce(
      () =>
        new Promise<void>((res) => {
          deck1.paused = false;
          resolvePlay = res;
        })
    );

    const playPromise = engine.playMusic('mus_a', { fadeMs: 0 });
    // Stop before deck1.play() resolves
    engine.stopMusic(0);
    resolvePlay();
    await playPromise;

    expect(engine.isPlaying()).toBe(false);
    expect(deck1.pause).toHaveBeenCalled();
    expect(deck1.paused).toBe(true);
    engine.dispose();
  });

  it('RB-17: prefers .mp3 first, does not retry .ogg on NotAllowedError or AbortError, but retries on codec error', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();
    await engine.unlock();

    // 1. NotAllowedError -> must NOT switch src to .ogg or call play() a second time
    const deck1 = createdElements[1];
    const notAllowed = Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' });
    deck1.play.mockRejectedValueOnce(notAllowed);

    await engine.playMusic('mus_a', { fadeMs: 0 });
    expect(deck1.play).toHaveBeenCalledTimes(1);
    expect(deck1.src).toContain('.mp3');
    expect(deck1.src).not.toContain('.ogg');

    // 2. AbortError -> must NOT switch src to .ogg
    const deck0 = createdElements[0];
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    deck0.play.mockRejectedValueOnce(abortErr);

    await engine.playMusic('mus_b', { fadeMs: 0 });
    expect(deck0.play).toHaveBeenCalledTimes(1);
    expect(deck0.src).toContain('.mp3');

    // 3. NotSupportedError (codec failure) -> SHOULD fallback to .ogg
    deck1.play.mockReset();
    const codecErr = Object.assign(new Error('Unsupported codec'), { name: 'NotSupportedError' });
    deck1.play.mockRejectedValueOnce(codecErr).mockResolvedValueOnce(undefined);

    await engine.playMusic('mus_a', { fadeMs: 0, restart: true });
    expect(deck1.play).toHaveBeenCalledTimes(2);
    expect(deck1.src).toContain('.ogg');
    engine.dispose();
  });

  it('RB-18: does not spawn SFX voices while AudioContext is suspended', async () => {
    const { mockCtx, createdSources } = installWebAudioMocks('suspended');
    // Keep ctx suspended on resume attempt (simulating pre-gesture browser block)
    mockCtx.resume.mockImplementation(async () => {
      // remains suspended
    });
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();

    engine.playSfx('sfx_ui_click');
    engine.playSfx('sfx_ui_click');
    await new Promise((r) => setTimeout(r, 10));

    expect(createdSources).toHaveLength(0);
    engine.dispose();
  });

  it('RB-18: awaits in-flight manifestsPromise instead of dropping SFX during startup', async () => {
    const { createdSources } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch({ delayMs: 15 });

    const engine = new AudioEngine();
    // Start manifests loading (in-flight, manifestsLoaded === false)
    const manifestJob = engine.loadManifests();
    // Immediately request SFX while manifests are still in flight
    engine.playSfx('sfx_ui_click');

    await manifestJob;
    await new Promise((r) => setTimeout(r, 25));

    expect(createdSources.length).toBeGreaterThanOrEqual(1);
    expect(createdSources[0].start).toHaveBeenCalledWith(0);
    engine.dispose();
  });

  it('RB-19: resets manifestsPromise on total fetch failure so subsequent loadManifests retries', async () => {
    installWebAudioMocks('running');
    const failingFetch = makeManifestFetch({ failBoth: true });
    (globalThis as unknown as { fetch: unknown }).fetch = failingFetch;

    const engine = new AudioEngine();
    await engine.loadManifests();
    expect(engine.getStateSnapshot().manifestsLoaded).toBe(false);

    const workingFetch = makeManifestFetch();
    (globalThis as unknown as { fetch: unknown }).fetch = workingFetch;

    await engine.loadManifests();
    expect(engine.getStateSnapshot().manifestsLoaded).toBe(true);
    expect(engine.getMusicTracks().length).toBe(2);
    engine.dispose();
  });

  it('RB-19: dispose() detaches deck audio src and clears internal SFX caches', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();
    await engine.playMusic('mus_a', { fadeMs: 0 });
    engine.playSfx('sfx_ui_click');
    await new Promise((r) => setTimeout(r, 10));

    engine.dispose();

    const deckElements = createdElements.slice(0, 2);
    expect(deckElements).toHaveLength(2);
    for (const el of deckElements) {
      expect(el.removeAttribute).toHaveBeenCalledWith('src');
      expect(el.load).toHaveBeenCalled();
    }
    expect(engine.isUnlocked()).toBe(false);
    expect(engine.isPlaying()).toBe(false);
  });

  it('v1.16.1: plays first-click SFX once suspended AudioContext resumes to running', async () => {
    const { createdSources } = installWebAudioMocks('suspended');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();

    engine.playSfx('sfx_ui_click');
    await new Promise((r) => setTimeout(r, 25));

    expect(createdSources.length).toBe(1);
    expect(createdSources[0].start).toHaveBeenCalledWith(0);
    engine.dispose();
  });

  it('v1.16.1: does not drop slow-network non-hover SFX (500ms), while dropping slow hover SFX (>200ms)', async () => {
    const { createdSources } = installWebAudioMocks('running');
    const baseFetch = makeManifestFetch();
    (globalThis as unknown as { fetch: unknown }).fetch = vi.fn(async (url: string) => {
      if (url.includes('sfx_manifest.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            cues: [
              { id: 'sfx_ui_click', title: 'Click', ogg: 'assets/audio/sfx/click.ogg', mp3: 'assets/audio/sfx/click.mp3' },
              { id: 'sfx_ui_hover', title: 'Hover', ogg: 'assets/audio/sfx/hover.ogg', mp3: 'assets/audio/sfx/hover.mp3' },
            ],
          }),
        };
      }
      if (url.includes('/sfx/')) {
        await new Promise((r) => setTimeout(r, 420));
        return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(16) };
      }
      return baseFetch(url);
    });

    const engine = new AudioEngine();
    await engine.loadManifests();

    engine.playSfx('sfx_ui_click');
    engine.playSfx('sfx_ui_hover');
    await new Promise((r) => setTimeout(r, 500));

    // Only click should play; hover (>200ms) is dropped
    expect(createdSources.length).toBe(1);
    expect(createdSources[0].start).toHaveBeenCalledWith(0);
    engine.dispose();
  });

  it('v1.16.1: keeps unlock listeners bound after early Enter + NotAllowedError so next gesture starts music', async () => {
    const { createdElements } = installWebAudioMocks('suspended');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch({ delayMs: 20 });

    const engine = new AudioEngine();
    // Click Enter before manifests finish loading
    const manifestJob = engine.loadManifests();
    const firstPlay = engine.playMusic('mus_a', { fadeMs: 0 });
    await engine.unlock();
    await firstPlay;

    // Make the post-manifest auto-retry reject with NotAllowedError (expired user gesture)
    const deck1 = createdElements[1];
    const notAllowed = Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' });
    deck1.play.mockRejectedValueOnce(notAllowed);

    await manifestJob;
    await new Promise((r) => setTimeout(r, 10));
    expect(engine.isPlaying()).toBe(false);

    // Unlock listener must still be bound so next user gesture (unlock()) retries and succeeds
    const win = globalThis.window as unknown as { addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
    const addCount = win.addEventListener.mock.calls.filter((c) => c[0] === 'pointerdown').length;
    const removeCount = win.removeEventListener.mock.calls.filter((c) => c[0] === 'pointerdown').length;
    expect(addCount).toBeGreaterThan(removeCount);

    await engine.unlock();
    expect(engine.isPlaying()).toBe(true);
    engine.dispose();
  });

  it('v1.16.1: calls nextDeck.audio.play() synchronously before suspended ctx.resume() resolves', async () => {
    const { mockCtx, createdElements } = installWebAudioMocks('suspended');
    let resolveResume!: () => void;
    mockCtx.resume.mockImplementationOnce(
      () =>
        new Promise<void>((res) => {
          resolveResume = () => {
            mockCtx.state = 'running';
            res();
          };
        })
    );
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();

    const playJob = engine.playMusic('mus_a', { fadeMs: 0 });
    // Before ctx.resume() has resolved, deck1.play() must ALREADY have been invoked synchronously
    const deck1 = createdElements[1];
    expect(deck1.play).toHaveBeenCalledTimes(1);

    resolveResume();
    await playJob;
    expect(engine.isPlaying()).toBe(true);
    engine.dispose();
  });

  it('v1.16.2: direct-media single-deck mode skips createMediaElementSource, reuses deck 0, and plays .mp3 without AudioContext', async () => {
    const { mockCtx, createdElements } = installWebAudioMocks('suspended');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine({ forceDirectMusic: true });
    await engine.loadManifests();

    // Play bootstrap track then switch tracks while AudioContext is still suspended
    await engine.playMusic('mus_title_lobby', { fadeMs: 0 });
    expect(engine.isPlaying()).toBe(true);
    expect(mockCtx.createMediaElementSource).not.toHaveBeenCalled();
    expect(createdElements[0].src).toContain('mus_title_lobby.mp3');
    expect(createdElements[0].crossOrigin).toBe('');
    expect(createdElements[0].setAttribute).toHaveBeenCalledWith('playsinline', 'true');

    await engine.playMusic('mus_a', { fadeMs: 0 });
    expect(createdElements[0].src).toContain('a.mp3');
    expect(createdElements[1].play).not.toHaveBeenCalled();

    engine.setMuted(true);
    expect(createdElements[0].muted).toBe(true);
    engine.setMuted(false);
    expect(createdElements[0].muted).toBe(false);
    expect(createdElements[0].volume).toBeGreaterThan(0);

    await engine.playMusic('mus_b', { fadeMs: 0 });
    expect(createdElements[0].src).toContain('b.mp3');
    expect(createdElements[1].play).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('v1.16.2: bootstrap mus_title_lobby plays immediately before loadManifests resolves', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch({ delayMs: 80 });

    const engine = new AudioEngine({ forceDirectMusic: true });
    // Do NOT await loadManifests() — simulate instant tap on Enter Stock Exchange
    await engine.playMusic('mus_title_lobby', { fadeMs: 0 });

    expect(engine.isPlaying()).toBe(true);
    expect(createdElements[0].src).toContain('mus_title_lobby.mp3');
    expect(createdElements[0].play).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('v1.16.7: bootstrap mus_battle_forecast_war (After-Hours Fog) plays immediately before loadManifests resolves', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch({ delayMs: 80 });

    const engine = new AudioEngine({ forceDirectMusic: true });
    await engine.playMusic('mus_battle_forecast_war', { fadeMs: 0 });

    expect(engine.isPlaying()).toBe(true);
    expect(createdElements[0].src).toContain('mus_battle_forecast_war.mp3');
    expect(createdElements[0].play).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('v1.16.2: resumes iOS "interrupted" AudioContext state in unlock() and playSfx()', async () => {
    const { mockCtx, createdSources } = installWebAudioMocks('suspended');
    (mockCtx as { state: string }).state = 'interrupted';
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();

    engine.playSfx('sfx_ui_click');
    await new Promise((r) => setTimeout(r, 25));

    expect(mockCtx.resume).toHaveBeenCalled();
    expect(createdSources.length).toBe(1);
    expect(createdSources[0].start).toHaveBeenCalledWith(0);
    engine.dispose();
  });

  it('v1.16.2: unlock() starts pendingMusic synchronously before ctx.resume() resolves', async () => {
    const { mockCtx, createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();
    await engine.unlock();

    // Queue pendingMusic via NotAllowedError on deck1
    const notAllowed = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    createdElements[1].play.mockRejectedValueOnce(notAllowed);
    await engine.playMusic('mus_a', { fadeMs: 0 });
    expect(engine.isPlaying()).toBe(false);

    // Re-suspend AudioContext and block resume() on a deferred list of resolvers
    mockCtx.state = 'suspended';
    const resumeResolvers: Array<() => void> = [];
    mockCtx.resume.mockImplementation(
      () =>
        new Promise<void>((res) => {
          resumeResolvers.push(() => {
            mockCtx.state = 'running';
            res();
          });
        })
    );

    const beforeDeck0Calls = createdElements[0].play.mock.calls.length;
    const unlockJob = engine.unlock();

    // Before ctx.resume() resolves, pendingMusic play() must ALREADY have been invoked synchronously!
    expect(createdElements[0].play.mock.calls.length).toBe(beforeDeck0Calls + 1);

    for (const r of resumeResolvers) r();
    await unlockJob;
    expect(engine.isPlaying()).toBe(true);
    engine.dispose();
  });
});
