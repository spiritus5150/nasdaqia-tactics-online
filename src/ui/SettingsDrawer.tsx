/**
 * Nasdaqia Tactics Online v1 — Settings & QA Drawer
 * Mutually exclusive slide-over (desktop) / sheet (mobile) with `×` dismiss.
 */

import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { APP_VERSION_LABEL, type VixRegime } from '../core';
import type { DayNightMode } from '../render/types';
import type { VignetteSpeed } from './battle/types';
import { useGameStore } from '../state/gameStore';
import type { UiModeOverride } from '../state/gameStore';
import { IconSoundOff, IconSoundOn } from './uiIcons';
import { useDialogA11y } from './useDialogA11y';

const RESET_UI_PREFS = {
  uiModeOverride: 'auto' as UiModeOverride,
  dayNightMode: 'auto' as DayNightMode,
  vixRegimeOverride: null as VixRegime | null,
  vignetteSpeed: 'normal' as VignetteSpeed,
  reducedMotion: false,
  lowFx: false,
  colorblindAssist: false,
  showCoords: false,
  showFlankDividers: true,
};

export const SettingsDrawer: React.FC = () => {
  const {
    screen,
    activeDrawer,
    closeAllDrawers,
    leaveMatchToTitle,
    triggerForfeit,
    gameState,
    prefs,
    updatePrefs,
    isMobile,
    viewportSize,
    setScreen,
    setHelpOpen,
    marketFeed,
    setupConfig,
    setSetupConfig,
    pushToast,
  } = useGameStore();

  const [audioSnap, setAudioSnap] = useState(() => audioEngine.getStateSnapshot());
  const [confirmClearData, setConfirmClearData] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const isOpen = activeDrawer === 'settings';

  useEffect(() => audioEngine.subscribe(setAudioSnap), []);
  useEffect(() => {
    if (!isOpen) setConfirmClearData(false);
  }, [isOpen]);

  useDialogA11y({ open: isOpen, onClose: closeAllDrawers, containerRef: drawerRef });

  if (!isOpen) return null;

  const isOverflowZero =
    typeof document !== 'undefined'
      ? document.documentElement.scrollWidth <= document.documentElement.clientWidth
      : true;

  const content = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {screen === 'match' && (
        <section>
          <div className="rail-section-title" style={{ marginBottom: 6 }}>
            Active Match
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {gameState && gameState.phase !== 'FINISHED' && (
              <button
                type="button"
                className="btn btn-sm btn-touch"
                data-testid="settings-forfeit-btn"
                style={{ width: '100%' }}
                onClick={() => {
                  closeAllDrawers();
                  triggerForfeit();
                }}
              >
                Forfeit Match
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-danger btn-touch"
              data-testid="settings-return-title-btn"
              style={{ width: '100%' }}
              onClick={leaveMatchToTitle}
            >
              ← Return to Title
            </button>
          </div>
        </section>
      )}

      {/* Audio */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          <span>Audio Mix</span>
          <button
            type="button"
            className={`btn btn-sm ${audioSnap.muted ? 'btn-danger' : ''}`}
            data-testid="settings-audio-mute-btn"
            aria-label={audioSnap.muted ? 'Unmute audio' : 'Mute audio'}
            onClick={() => audioEngine.toggleMute()}
          >
            {audioSnap.muted ? <IconSoundOff size={14} /> : <IconSoundOn size={14} />}
            <span>{audioSnap.muted ? 'Unmute' : 'Mute All'}</span>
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
          disabled={screen === 'match'}
          onClick={() => {
            if (screen === 'match') return;
            closeAllDrawers();
            setScreen('jukebox');
          }}
        >
          Open Sound Test Jukebox
        </button>
        {screen === 'match' && (
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)', marginTop: 4 }}>
            Jukebox is disabled mid-match to keep your active game intact.
          </div>
        )}
      </section>

      {/* UI Layout & QA */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          UI Layout &amp; QA Override
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 8 }}>
          {(['auto', 'mobile', 'desktop'] as UiModeOverride[]).map((mode) => (
            <button
              key={mode}
              type="button"
              data-testid={`settings-ui-mode-${mode}`}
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
            aria-label="Show Tile Coords"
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
            aria-label="Show Flank Dividers"
            aria-checked={prefs.showFlankDividers}
            className={`toggle-switch ${prefs.showFlankDividers ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ showFlankDividers: !prefs.showFlankDividers })}
          />
        </div>
      </section>

      {/* Help & Controls */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          Help &amp; Controls
        </div>
        <button
          type="button"
          className="btn btn-sm btn-touch"
          data-testid="settings-help-btn"
          aria-label="Help and keybindings"
          style={{ width: '100%', justifyContent: 'space-between' }}
          onClick={() => {
            closeAllDrawers();
            setHelpOpen(true);
          }}
        >
          <span>Help &amp; Keyboard Shortcuts</span>
          <kbd>?</kbd>
        </button>
      </section>

      {/* Visual & Accessibility */}
      <section>
        <div className="rail-section-title" style={{ marginBottom: 6 }}>
          Visual &amp; Motion
        </div>
        <div style={{ marginBottom: 10 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            Day / Night Lighting Override
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {([
              ['auto', 'Auto'],
              ['day', 'Day'],
              ['night', 'Night'],
            ] as Array<[DayNightMode, string]>).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`btn btn-sm btn-touch ${prefs.dayNightMode === mode ? 'btn-active' : ''}`}
                onClick={() => updatePrefs({ dayNightMode: mode })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 10 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            VIX Weather Override
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${prefs.vixRegimeOverride === null ? 'btn-active' : ''}`}
              style={{ padding: '0 4px', minHeight: isMobile ? 38 : 28 }}
              onClick={() => updatePrefs({ vixRegimeOverride: null })}
            >
              Auto
            </button>
            {([
              ['calm', 'Calm'],
              ['normal', 'Norm'],
              ['elevated', 'Elev'],
              ['panic', 'Panic'],
            ] as Array<[VixRegime, string]>).map(([r, label]) => (
              <button
                key={r}
                type="button"
                className={`btn btn-sm ${prefs.vixRegimeOverride === r ? 'btn-active' : ''}`}
                style={{ padding: '0 4px', minHeight: isMobile ? 38 : 28 }}
                title={`Force ^VIX ${r} weather`}
                onClick={() => updatePrefs({ vixRegimeOverride: r })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ marginBottom: 10 }}>
          <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            Battle Animations
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            {([
              ['normal', 'Normal'],
              ['fast', 'Fast'],
              ['skip', 'Skip'],
            ] as Array<[VignetteSpeed, string]>).map(([sp, label]) => (
              <button
                key={sp}
                type="button"
                className={`btn btn-sm btn-touch ${prefs.vignetteSpeed === sp ? 'btn-active' : ''}`}
                title={
                  sp === 'normal'
                    ? 'Full Battle Clash & Cut-In speed'
                    : sp === 'fast'
                      ? 'Accelerated 0.55× combat animation speed'
                      : 'Skip clash vignettes (instant hit feedback)'
                }
                onClick={() => updatePrefs({ vignetteSpeed: sp })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="toggle-row">
          <span>v1.1+ Terrain Default</span>
          <button
            type="button"
            role="switch"
            aria-label="v1.1+ Terrain Default"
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
            aria-label="Reduced Motion"
            aria-checked={prefs.reducedMotion}
            className={`toggle-switch ${prefs.reducedMotion ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ reducedMotion: !prefs.reducedMotion })}
          />
        </div>
        <div className="toggle-row">
          <span>Colorblind Assist</span>
          <button
            type="button"
            role="switch"
            aria-label="Colorblind Assist"
            aria-checked={prefs.colorblindAssist}
            className={`toggle-switch ${prefs.colorblindAssist ? 'is-on' : ''}`}
            onClick={() => updatePrefs({ colorblindAssist: !prefs.colorblindAssist })}
          />
        </div>
        <div className="toggle-row" style={{ alignItems: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span>Low-FX / Lighter 2.5D Props</span>
            <span className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              Disables bloom post-processing, glass blur &amp; heavy FX for smoother GPU FPS
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Low-FX / Lighter 2.5D Props"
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
        {!confirmClearData ? (
          <button
            type="button"
            className="btn btn-sm btn-danger"
            style={{ marginTop: 8, width: '100%' }}
            onClick={() => setConfirmClearData(true)}
          >
            Clear Saved Local Data
          </button>
        ) : (
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              style={{ flex: 1 }}
              onClick={() => {
                updatePrefs(RESET_UI_PREFS);
                try {
                  localStorage.removeItem('nasdaqia_ui_prefs_v1');
                  localStorage.removeItem('nasdaqia_saved_armies_v1');
                  localStorage.removeItem('nasdaqia_recent_replays_v1');
                } catch {
                  // ignore
                }
                setConfirmClearData(false);
                pushToast('Cleared local saved data (armies, replays, UI prefs) and reset defaults.', 'warn');
              }}
            >
              Confirm Clear?
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setConfirmClearData(false)}
            >
              Cancel
            </button>
          </div>
        )}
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
        <div ref={drawerRef} className="mobile-drawer-panel">
          <div className="drawer-header">
            <span className="drawer-title">Settings &amp; QA · {APP_VERSION_LABEL}</span>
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
      <div ref={drawerRef} className="desktop-drawer-panel">
        <div className="drawer-header">
          <span className="drawer-title">Settings &amp; QA · {APP_VERSION_LABEL}</span>
          <button type="button" className="drawer-close-btn" style={{ minWidth: 34, minHeight: 34 }} onClick={closeAllDrawers} aria-label="Close settings">
            ×
          </button>
        </div>
        <div className="drawer-body scroll-y">{content}</div>
      </div>
    </div>
  );
};
