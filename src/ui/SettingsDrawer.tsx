/**
 * Nasdaqia Tactics Online v1 — Settings & QA Drawer
 * Mutually exclusive slide-over (desktop) / sheet (mobile) with `×` dismiss.
 */

import React, { useEffect, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import type { VixRegime } from '../core';
import type { DayNightMode } from '../render/types';
import type { VignetteSpeed } from './battle/types';
import { useGameStore } from '../state/gameStore';
import type { UiModeOverride } from '../state/gameStore';

export const SettingsDrawer: React.FC = () => {
  const {
    activeDrawer,
    closeAllDrawers,
    prefs,
    updatePrefs,
    isMobile,
    viewportSize,
    setScreen,
    marketFeed,
    setupConfig,
    setSetupConfig,
    pushToast,
  } = useGameStore();

  const [audioSnap, setAudioSnap] = useState(() => audioEngine.getStateSnapshot());

  useEffect(() => audioEngine.subscribe(setAudioSnap), []);

  if (activeDrawer !== 'settings') return null;

  const isOverflowZero =
    typeof document !== 'undefined'
      ? document.documentElement.scrollWidth <= document.documentElement.clientWidth
      : true;

  const content = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Layout & QA */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          Layout &amp; QA Override
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 8 }}>
          {(['auto', 'mobile', 'desktop'] as UiModeOverride[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`btn btn-sm ${prefs.uiModeOverride === mode ? 'btn-active' : ''}`}
              onClick={() => updatePrefs({ uiModeOverride: mode })}
            >
              {mode.toUpperCase()}
            </button>
          ))}
        </div>
        <div
          className="font-mono text-muted tnum"
          style={{
            fontSize: 'var(--type-micro)',
            padding: '6px 8px',
            background: 'var(--surface-inset)',
            borderRadius: 'var(--radius-xs)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          {viewportSize.w}×{viewportSize.h} · {isMobile ? '.is-mobile' : '.is-desktop'} · Overflow:{' '}
          <span className={isOverflowZero ? 'text-bull' : 'text-danger'}>
            {isOverflowZero ? '0px' : 'WARN'}
          </span>
        </div>
        <div className="toggle-row">
          <span>Show Tile Coords</span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.showCoords}
            className={`toggle-switch ${prefs.showCoords ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ showCoords: !prefs.showCoords })}
          />
        </div>
        <div className="toggle-row">
          <span>Show Flank Dividers</span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.showFlankDividers}
            className={`toggle-switch ${prefs.showFlankDividers ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ showFlankDividers: !prefs.showFlankDividers })}
          />
        </div>
      </section>

      {/* Audio */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          <span>Audio Mix</span>
          <button
            type="button"
            className={`btn btn-sm ${audioSnap.muted ? 'btn-danger' : ''}`}
            onClick={() => audioEngine.toggleMute()}
          >
            {audioSnap.muted ? 'Unmute' : 'Mute All'}
          </button>
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--type-micro)', marginBottom: 8 }}>
          <span className="font-mono text-secondary tnum">
            Master: {Math.round(audioSnap.masterVolume * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(audioSnap.masterVolume * 100)}
            onChange={(e) => audioEngine.setMasterVolume(Number(e.target.value) / 100)}
            className="slider-field"
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--type-micro)', marginBottom: 8 }}>
          <span className="font-mono text-secondary tnum">
            Music: {Math.round(audioSnap.musicVolume * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(audioSnap.musicVolume * 100)}
            onChange={(e) => audioEngine.setMusicVolume(Number(e.target.value) / 100)}
            className="slider-field"
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--type-micro)', marginBottom: 8 }}>
          <span className="font-mono text-secondary tnum">
            SFX: {Math.round(audioSnap.sfxVolume * 100)}%
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(audioSnap.sfxVolume * 100)}
            onChange={(e) => audioEngine.setSfxVolume(Number(e.target.value) / 100)}
            className="slider-field"
          />
        </label>
        <button
          type="button"
          className="btn btn-sm"
          style={{ width: '100%' }}
          onClick={() => {
            closeAllDrawers();
            setScreen('jukebox');
          }}
        >
          🎵 Open Sound Test Jukebox
        </button>
      </section>

      {/* Visual & Accessibility */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          Visual &amp; Motion
        </div>
        <div style={{ marginBottom: 8 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            Day / Night Lighting
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {(['auto', 'day', 'night'] as DayNightMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`btn btn-sm ${prefs.dayNightMode === mode ? 'btn-active' : ''}`}
                onClick={() => updatePrefs({ dayNightMode: mode })}
              >
                {mode.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 8 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            VIX Weather Override
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${prefs.vixRegimeOverride === null ? 'btn-active' : ''}`}
              onClick={() => updatePrefs({ vixRegimeOverride: null })}
            >
              Auto
            </button>
            {(['calm', 'normal', 'elevated', 'panic'] as VixRegime[]).map((r) => (
              <button
                key={r}
                type="button"
                className={`btn btn-sm ${prefs.vixRegimeOverride === r ? 'btn-active' : ''}`}
                style={{ padding: '0 4px' }}
                onClick={() => updatePrefs({ vixRegimeOverride: r })}
              >
                {r.slice(0, 4).toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 8 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            Battle Vignette Speed
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {(['normal', 'fast', 'skip'] as VignetteSpeed[]).map((sp) => (
              <button
                key={sp}
                type="button"
                className={`btn btn-sm ${prefs.vignetteSpeed === sp ? 'btn-active' : ''}`}
                onClick={() => updatePrefs({ vignetteSpeed: sp })}
              >
                {sp.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="toggle-row">
          <span>v1.1+ Terrain Default</span>
          <button
            type="button"
            role="switch"
            aria-checked={setupConfig.enableV11Terrain}
            className={`toggle-switch ${setupConfig.enableV11Terrain ? 'is-on' : ''}`}
            onClick={() => setSetupConfig({ enableV11Terrain: !setupConfig.enableV11Terrain })}
          />
        </div>
        <div className="toggle-row">
          <span>Reduced Motion</span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.reducedMotion}
            className={`toggle-switch ${prefs.reducedMotion ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ reducedMotion: !prefs.reducedMotion })}
          />
        </div>
        <div className="toggle-row">
          <span>Colorblind Pattern Assist</span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.colorblindAssist}
            className={`toggle-switch ${prefs.colorblindAssist ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ colorblindAssist: !prefs.colorblindAssist })}
          />
        </div>
        <div className="toggle-row">
          <span>Low-FX Glass (No Blur)</span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.lowFx}
            className={`toggle-switch ${prefs.lowFx ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ lowFx: !prefs.lowFx })}
          />
        </div>
      </section>

      {/* Data Status */}
      <section style={{ fontSize: 'var(--type-micro)', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
        <div className="rail-section-title" style={{ marginBottom: 4 }}>
          Market Feed
        </div>
        <div>{marketFeed?.statusLabel ?? 'Offline'}</div>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          style={{ marginTop: 8, width: '100%' }}
          onClick={() => {
            try {
              localStorage.removeItem('nasdaqia_ui_prefs_v1');
              localStorage.removeItem('nasdaqia_saved_armies_v1');
              localStorage.removeItem('nasdaqia_recent_replays_v1');
            } catch {
              // ignore
            }
            pushToast('Cleared local saved data (armies, replays, UI prefs).', 'warn');
          }}
        >
          Clear Saved Local Data
        </button>
      </section>
    </div>
  );

  if (isMobile) {
    return (
      <div
        className="mobile-drawer-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeAllDrawers();
        }}
      >
        <div className="mobile-drawer-panel">
          <div className="drawer-header">
            <span className="drawer-title">Settings &amp; QA</span>
            <button type="button" className="drawer-close-btn" onClick={closeAllDrawers} aria-label="Close settings">
              ×
            </button>
          </div>
          <div className="drawer-body scroll-y">{content}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="desktop-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAllDrawers();
      }}
    >
      <div className="desktop-drawer-panel">
        <div className="drawer-header">
          <span className="drawer-title">Settings &amp; QA</span>
          <button type="button" className="drawer-close-btn" style={{ minWidth: 34, minHeight: 34 }} onClick={closeAllDrawers} aria-label="Close settings">
            ×
          </button>
        </div>
        <div className="drawer-body scroll-y">{content}</div>
      </div>
    </div>
  );
};
