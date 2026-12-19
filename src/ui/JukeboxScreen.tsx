/**
 * Nasdaqia Tactics Online v1 — Sound Test Jukebox & Live Spectrum Visualizer
 * Plays ALL 14 music tracks (genre/BPM/map/Choir badges) + ALL 44 SFX cues
 * + real-time `<canvas>` frequency bars powered by `audioEngine.getFrequencyData()`.
 */

import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import type { MusicTrackEntry, SfxCueEntry } from '../audio/AudioEngine';
import { useGameStore } from '../state/gameStore';
import { TickerRibbon } from './TickerRibbon';

export const JukeboxScreen: React.FC = () => {
  const { marketFeed, prefs, setScreen } = useGameStore();
  const [tracks, setTracks] = useState<MusicTrackEntry[]>(() => audioEngine.getMusicTracks());
  const [cues, setCues] = useState<SfxCueEntry[]>(() => audioEngine.getSfxCues());
  const [audioSnap, setAudioSnap] = useState(() => audioEngine.getStateSnapshot());
  const [tab, setTab] = useState<'music' | 'sfx'>('music');
  const [sfxFilter, setSfxFilter] = useState<string>('all');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    void audioEngine.loadManifests().then(() => {
      setTracks(audioEngine.getMusicTracks());
      setCues(audioEngine.getSfxCues());
    });
    return audioEngine.subscribe(setAudioSnap);
  }, []);

  // Real-time AnalyserNode spectrum visualizer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const freqBuf = new Uint8Array(128);
    const peaks = new Float32Array(32);

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 110;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Subtle terminal baseline grid
      ctx.strokeStyle = 'rgba(45, 63, 94, 0.4)';
      ctx.lineWidth = 1;
      for (let gy = 20; gy < h; gy += 22) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      const data = audioEngine.getFrequencyData(freqBuf);
      const bars = 32;
      const gap = 4;
      const barW = Math.max(4, (w - gap * (bars - 1)) / bars);

      for (let i = 0; i < bars; i++) {
        const rawVal = prefs.reducedMotion || audioSnap.muted ? 0 : data[i * 2] ?? 0;
        const norm = rawVal / 255;
        const bh = Math.max(3, norm * (h - 14));
        if (norm > peaks[i]) peaks[i] = norm;
        else peaks[i] = Math.max(0, peaks[i] - 0.014);

        const x = i * (barW + gap);
        const y = h - bh;
        const grad = ctx.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, '#00e5a0');
        grad.addColorStop(0.65, '#f59e0b');
        grad.addColorStop(1, '#ff5277');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, barW, bh);

        const peakY = h - Math.max(4, peaks[i] * (h - 14)) - 2;
        ctx.fillStyle = '#f3f6fb';
        ctx.fillRect(x, peakY, barW, 2);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [audioSnap.muted, prefs.reducedMotion]);

  const currentTrack = tracks.find((t) => t.id === audioSnap.currentTrackId) ?? null;
  const sfxCategories = ['all', 'ui', 'movement', 'combat', 'hype', 'skill', 'event'];
  const visibleCues = sfxFilter === 'all' ? cues : cues.filter((c) => c.category === sfxFilter);

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
      />

      <div className="screen-header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
            SOUND TEST JUKEBOX
          </h1>
          <span className="pill pill-bull tnum">{tracks.length} Tracks</span>
          <span className="pill pill-indigo tnum">{cues.length} SFX</span>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setScreen('title')}>
          ← Title
        </button>
      </div>

      <div className="screen-scroll" style={{ alignItems: 'stretch' }}>
        <div style={{ width: '100%', maxWidth: 1200, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Visualizer & Transport */}
          <div className="jukebox-visualizer-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div className="font-display" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
                  {currentTrack ? currentTrack.title : 'Select a Track'}
                </div>
                <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                  {currentTrack
                    ? `${currentTrack.genre} · ${currentTrack.bpm} BPM${currentTrack.hasChoir ? ' · CATHEDRAL CHOIR' : ''}`
                    : 'Live Web Audio AnalyserNode Spectrum'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void audioEngine.playMusic('mus_map_ipo_trading_floor', { fadeMs: 1200 })}
                >
                  Open Market (120)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void audioEngine.playMusic('mus_battle_forecast_war', { fadeMs: 1200 })}
                >
                  Forecast of War (108)
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => void audioEngine.playMusic('mus_closing_bell', { fadeMs: 1200 })}
                >
                  Closing Bell (142)
                </button>
                <button type="button" className="btn btn-sm" onClick={() => audioEngine.stopMusic()}>
                  ■ Stop
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${audioSnap.muted ? 'btn-danger' : ''}`}
                  onClick={() => audioEngine.toggleMute()}
                >
                  {audioSnap.muted ? '🔇 Muted' : '🔊 Mute'}
                </button>
              </div>
            </div>

            <canvas ref={canvasRef} className="jukebox-canvas" aria-label="Live audio spectrum visualizer" />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              <label style={{ fontSize: 'var(--type-micro)', fontFamily: 'var(--font-mono)' }}>
                Master {Math.round(audioSnap.masterVolume * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(audioSnap.masterVolume * 100)}
                  onChange={(e) => audioEngine.setMasterVolume(Number(e.target.value) / 100)}
                  className="slider-field"
                />
              </label>
              <label style={{ fontSize: 'var(--type-micro)', fontFamily: 'var(--font-mono)' }}>
                Music {Math.round(audioSnap.musicVolume * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(audioSnap.musicVolume * 100)}
                  onChange={(e) => audioEngine.setMusicVolume(Number(e.target.value) / 100)}
                  className="slider-field"
                />
              </label>
              <label style={{ fontSize: 'var(--type-micro)', fontFamily: 'var(--font-mono)' }}>
                SFX {Math.round(audioSnap.sfxVolume * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(audioSnap.sfxVolume * 100)}
                  onChange={(e) => audioEngine.setSfxVolume(Number(e.target.value) / 100)}
                  className="slider-field"
                />
              </label>
            </div>
          </div>

          {/* Library Tabs */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'music'}
              className={`btn ${tab === 'music' ? 'btn-active' : ''}`}
              onClick={() => setTab('music')}
            >
              🎵 Music Tracks ({tracks.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sfx'}
              className={`btn ${tab === 'sfx' ? 'btn-active' : ''}`}
              onClick={() => setTab('sfx')}
            >
              ⚡ SFX Cues ({cues.length})
            </button>
          </div>

          {tab === 'music' ? (
            <div className="jukebox-grid">
              {tracks.map((tr) => {
                const isPlaying = audioSnap.currentTrackId === tr.id && audioSnap.playing;
                return (
                  <div key={tr.id} className={`jukebox-row ${isPlaying ? 'is-playing' : ''}`}>
                    <button
                      type="button"
                      className={`btn btn-sm ${isPlaying ? 'btn-primary' : ''}`}
                      style={{ minWidth: 36, minHeight: 36 }}
                      onClick={() => {
                        void audioEngine.unlock().then(() =>
                          audioEngine.playMusic(tr.id, { fadeMs: 350, restart: true })
                        );
                      }}
                      aria-label={`Play ${tr.title}`}
                    >
                      {isPlaying ? '♫' : '▶'}
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="font-display" style={{ fontSize: '0.92rem', fontWeight: 700 }}>
                        {tr.title}
                      </div>
                      <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                        {tr.genre}
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                        <span className="pill pill-flat tnum">{tr.bpm} BPM</span>
                        <span className="pill pill-flat tnum">{tr.durationSec.toFixed(0)}s</span>
                        {tr.hasChoir && <span className="pill pill-hype">Choir</span>}
                        {tr.mapId && <span className="pill pill-indigo">{tr.mapId.replace(/^(small|medium|large)_/, '')}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {sfxCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`btn btn-sm ${sfxFilter === cat ? 'btn-active' : ''}`}
                    onClick={() => setSfxFilter(cat)}
                  >
                    {cat.toUpperCase()}
                  </button>
                ))}
              </div>
              <div className="jukebox-grid">
                {visibleCues.map((cue) => (
                  <div key={cue.id} className="jukebox-row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ minWidth: 36, minHeight: 36 }}
                      onClick={() => audioEngine.playSfx(cue.id)}
                      aria-label={`Play SFX ${cue.label}`}
                    >
                      ▶
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                        <strong style={{ fontSize: 'var(--type-ui)' }}>{cue.label}</strong>
                        <span className="pill pill-flat tnum">{cue.durationSec.toFixed(2)}s</span>
                      </div>
                      <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                        {cue.id}
                      </div>
                      <div className="text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
                        {cue.description}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
