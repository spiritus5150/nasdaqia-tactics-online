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
  paused: boolean;
  currentTime: number;
  duration: number;
  crossOrigin: string;
  preload: string;
  load: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
  canPlayType: ReturnType<typeof vi.fn>;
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
    paused: true,
    currentTime: 0,
    duration: 120,
    crossOrigin: 'anonymous',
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

  it('RB-17: does not retry .mp3 on NotAllowedError or AbortError, but retries on codec error', async () => {
    const { createdElements } = installWebAudioMocks('running');
    (globalThis as unknown as { fetch: unknown }).fetch = makeManifestFetch();

    const engine = new AudioEngine();
    await engine.loadManifests();
    await engine.unlock();

    // 1. NotAllowedError -> must NOT switch src to .mp3 or call play() a second time
    const deck1 = createdElements[1];
    const notAllowed = Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' });
    deck1.play.mockRejectedValueOnce(notAllowed);

    await engine.playMusic('mus_a', { fadeMs: 0 });
    expect(deck1.play).toHaveBeenCalledTimes(1);
    expect(deck1.src).toContain('.ogg');
    expect(deck1.src).not.toContain('.mp3');

    // 2. AbortError -> must NOT switch src to .mp3
    const deck0 = createdElements[0];
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    deck0.play.mockRejectedValueOnce(abortErr);

    await engine.playMusic('mus_b', { fadeMs: 0 });
    expect(deck0.play).toHaveBeenCalledTimes(1);
    expect(deck0.src).toContain('.ogg');

    // 3. NotSupportedError (codec failure) -> SHOULD fallback to .mp3
    deck1.play.mockReset();
    const codecErr = Object.assign(new Error('Unsupported codec'), { name: 'NotSupportedError' });
    deck1.play.mockRejectedValueOnce(codecErr).mockResolvedValueOnce(undefined);

    await engine.playMusic('mus_a', { fadeMs: 0, restart: true });
    expect(deck1.play).toHaveBeenCalledTimes(2);
    expect(deck1.src).toContain('.mp3');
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
});
