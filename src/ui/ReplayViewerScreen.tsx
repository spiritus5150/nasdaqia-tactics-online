/**
 * Nasdaqia Tactics Online v1 — Deterministic Replay Viewer
 * Play / Pause / Step / Speed through recorded matches, verify state hash integrity,
 * export/import Base64url share codes, and browse recent local match history.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { audioEngine, resolveTitleLobbyMusicTrackId } from '../audio/AudioEngine';
import { applyAction, createInitialState, loadMap, normalizeMapId, parseMapGrid } from '../core';
import type { GameState, MapDef, ReplayLog } from '../core';
import { BoardCanvas } from '../render';
import { useGameStore } from '../state/gameStore';
import {
  decodeReplayShareCode,
  deleteSavedReplay,
  encodeReplayShareCode,
  loadSavedReplays,
} from '../state/replayStore';
import { TickerRibbon } from './TickerRibbon';

export const ReplayViewerScreen: React.FC = () => {
  const {
    data,
    mapThemes,
    spriteIndex,
    marketFeed,
    activeReplayToView,
    setScreen,
    pushToast,
    prefs,
  } = useGameStore();

  const [history, setHistory] = useState<ReplayLog[]>(() => loadSavedReplays());
  const [selectedReplay, setSelectedReplay] = useState<ReplayLog | null>(
    activeReplayToView ?? history[0] ?? null
  );
  const [mapDef, setMapDef] = useState<MapDef | null>(null);
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [codeInput, setCodeInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [importFeedback, setImportFeedback] = useState<'ok' | 'err' | null>(null);

  useEffect(() => {
    if (!selectedReplay) return;
    let alive = true;
    void audioEngine.playMapMusic(selectedReplay.rules.mapId, false, false, 600);
    void loadMap(selectedReplay.rules.mapId)
      .then((m) => {
        if (alive) setMapDef(m);
      })
      .catch(() => {});
    setStepIdx(0);
    setPlaying(false);
    return () => {
      alive = false;
    };
  }, [selectedReplay]);

  // Step timer
  useEffect(() => {
    if (!playing || !selectedReplay) return;
    if (stepIdx >= selectedReplay.actions.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => Math.min(selectedReplay.actions.length, prev + 1));
    }, Math.max(120, Math.round(700 / speed)));
    return () => window.clearTimeout(timer);
  }, [playing, selectedReplay, speed, stepIdx]);

  const playbackState = useMemo<{ state: GameState | null; hashOk: boolean }>(() => {
    if (!data || !selectedReplay || !mapDef) return { state: null, hashOk: true };
    let st = createInitialState({
      data,
      mapDef,
      matchSeed: selectedReplay.matchSeed,
      marketState: selectedReplay.lockedMarketState,
      matchId: selectedReplay.matchId,
      rules: selectedReplay.rules,
    });
    let hashOk = true;
    const count = Math.min(stepIdx, selectedReplay.actions.length);
    for (let i = 0; i < count; i++) {
      const entry = selectedReplay.actions[i];
      const res = applyAction(st, entry.action, data);
      if (!res.ok) {
        hashOk = false;
        break;
      }
      st = res.state;
      if (entry.stateHashAfter && st.stateHash !== entry.stateHashAfter) {
        hashOk = false;
      }
    }
    return { state: st, hashOk };
  }, [data, mapDef, selectedReplay, stepIdx]);

  const parsedMap = useMemo(() => {
    if (!mapDef || !selectedReplay) return null;
    return parseMapGrid(mapDef, {
      enableV11Terrain: selectedReplay.rules.enableV11Terrain,
      enableVixHazards: selectedReplay.rules.enableVixHazards,
      vixRegime: selectedReplay.lockedMarketState.vix.regime,
    });
  }, [mapDef, selectedReplay]);

  const mapTheme = selectedReplay && mapThemes ? mapThemes.maps[normalizeMapId(selectedReplay.rules.mapId)] ?? null : null;

  const handleExport = async () => {
    if (!selectedReplay) return;
    const code = encodeReplayShareCode(selectedReplay);
    setCodeInput(code);
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
      pushToast('Copied Base64url replay share code!', 'bull');
    } catch {
      pushToast('Replay code written to text input.', 'info');
    }
  };

  const handleImport = () => {
    const decoded = decodeReplayShareCode(codeInput);
    if (!decoded) {
      setImportFeedback('err');
      window.setTimeout(() => setImportFeedback(null), 2200);
      pushToast('Invalid replay share code or JSON.', 'error');
      return;
    }
    setSelectedReplay(decoded);
    setImportFeedback('ok');
    window.setTimeout(() => setImportFeedback(null), 2200);
    pushToast(`Loaded replay ${decoded.matchId} (${decoded.actions.length} actions)`, 'bull');
  };

  const totalActions = selectedReplay?.actions.length ?? 0;

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={selectedReplay?.lockedMarketState ?? marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
        locked={Boolean(selectedReplay)}
      />

      <div className="screen-header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
            REPLAY VIEWER
          </h1>
          {selectedReplay && (
            <span className={`pill ${playbackState.hashOk ? 'pill-bull' : 'pill-danger'} tnum`}>
              {playbackState.hashOk ? 'STATE HASH OK' : 'DRIFT DETECTED'}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-touch"
          onClick={() => {
            void audioEngine.playMusic(resolveTitleLobbyMusicTrackId(marketFeed?.state), { fadeMs: 500 });
            setScreen('title');
          }}
        >
          ← Title
        </button>
      </div>

      <div className="replay-layout">
        {/* Left Match History & Import */}
        <aside className="replay-sidebar scroll-y">
          <div className="rail-section-title" style={{ paddingTop: 0 }}>Import / Export Code</div>
          <input
            type="text"
            value={codeInput}
            onChange={(e) => {
              setCodeInput(e.target.value);
              if (importFeedback) setImportFeedback(null);
            }}
            placeholder="Base64url replay code..."
            className="input-field font-mono"
            style={{ fontSize: 'var(--type-micro)', minHeight: 32 }}
            aria-label="Replay share code"
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm btn-touch ${importFeedback === 'ok' ? 'btn-copy-ok' : importFeedback === 'err' ? 'btn-danger' : 'btn-primary'}`}
              style={{ flex: 1 }}
              disabled={!codeInput.trim()}
              title={!codeInput.trim() ? 'Paste a replay code or JSON first' : 'Load replay share code'}
              onClick={handleImport}
            >
              {importFeedback === 'ok' ? 'Loaded' : importFeedback === 'err' ? 'Invalid' : 'Load Code'}
            </button>
            <button
              type="button"
              className={`btn btn-sm btn-touch ${copiedCode ? 'btn-copy-ok' : ''}`}
              disabled={!selectedReplay}
              title={!selectedReplay ? 'Select a replay to export' : 'Copy replay share code'}
              onClick={() => void handleExport()}
            >
              {copiedCode ? 'Copied' : 'Export'}
            </button>
          </div>

          <div className="rail-section-title" style={{ marginTop: 4 }}>
            Recent Matches ({history.length})
          </div>
          {history.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              Complete a match (or paste a share code) to inspect every action deterministically!
            </div>
          ) : (
            history.map((r) => (
              <div
                key={r.matchId}
                style={{
                  padding: 7,
                  borderRadius: 'var(--radius-xs)',
                  background: selectedReplay?.matchId === r.matchId ? 'var(--accent-primary-tint)' : 'var(--surface-card)',
                  border: `1px solid ${selectedReplay?.matchId === r.matchId ? 'var(--accent-primary)' : 'var(--border-hairline)'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <button
                  type="button"
                  style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2 }}
                  onClick={() => setSelectedReplay(r)}
                >
                  <strong className="font-mono" style={{ fontSize: 'var(--type-micro)' }}>
                    {r.rules.mapId.replace(/_/g, ' ')}
                  </strong>
                  <span className="text-muted font-mono tnum" style={{ fontSize: 'var(--type-micro)' }}>
                    {r.actions.length} acts · Seed {r.matchSeed}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost text-danger"
                  style={{ alignSelf: 'flex-end', minHeight: 24 }}
                  onClick={() => {
                    const nextHistory = deleteSavedReplay(r.matchId);
                    setHistory(nextHistory);
                    if (selectedReplay?.matchId === r.matchId) {
                      setPlaying(false);
                      setStepIdx(0);
                      setSelectedReplay(nextHistory[0] ?? null);
                    }
                  }}
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </aside>

        {/* Center Board Playback */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
          <div style={{ flex: 1, minHeight: 0, position: 'relative', background: 'var(--bg-canvas)' }}>
            {selectedReplay && parsedMap ? (
              <BoardCanvas
                map={parsedMap}
                mapTheme={mapTheme}
                gameState={playbackState.state}
                viewerPlayer="spectator"
                cameraPreset="orbit_2_5d"
                spriteIndex={spriteIndex}
                reducedMotion={prefs.reducedMotion}
              />
            ) : (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
                <div style={{ maxWidth: 420 }}>
                  <h2 className="font-display" style={{ margin: '0 0 8px' }}>NO REPLAY SELECTED</h2>
                  <p className="text-secondary" style={{ fontSize: 'var(--type-body)' }}>
                    Play a Skirmish, Tutorial, or Local Hotseat match to record a deterministic replay automatically, or import a Base64url share code from the sidebar.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Scrubber Dock */}
          <div className="replay-scrubber-dock tnum">
            <button
              type="button"
              className="btn btn-sm btn-touch"
              disabled={!selectedReplay || totalActions === 0 || stepIdx <= 0}
              onClick={() => {
                setPlaying(false);
                setStepIdx((p) => Math.max(0, p - 1));
              }}
              aria-label="Step backward"
            >
              Prev
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary btn-touch"
              disabled={!selectedReplay || totalActions === 0}
              onClick={() => {
                if (stepIdx >= totalActions && totalActions > 0) setStepIdx(0);
                setPlaying((p) => !p);
              }}
              aria-label={playing ? 'Pause replay' : 'Play replay'}
            >
              {playing ? 'Pause' : stepIdx >= totalActions && totalActions > 0 ? 'Replay' : 'Play'}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-touch"
              disabled={!selectedReplay || totalActions === 0 || stepIdx >= totalActions}
              onClick={() => {
                setPlaying(false);
                setStepIdx((p) => Math.min(totalActions, p + 1));
              }}
              aria-label="Step forward"
            >
              Next
            </button>
            <input
              type="range"
              min={0}
              max={totalActions}
              value={selectedReplay ? stepIdx : 0}
              disabled={!selectedReplay || totalActions === 0}
              onChange={(e) => {
                setPlaying(false);
                setStepIdx(Number(e.target.value));
              }}
              className="slider-field"
              style={{ flex: 1, minWidth: 100 }}
              aria-label="Replay step scrubber"
            />
            <span className="pill pill-flat font-mono replay-scrubber-time">
              {selectedReplay ? stepIdx : 0} / {selectedReplay ? totalActions : 0}
            </span>
            <div style={{ display: 'inline-flex', gap: 3 }} aria-label="Playback speed">
              {[0.5, 1, 2, 4].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  disabled={!selectedReplay || totalActions === 0}
                  className={`btn btn-sm ${speed === sp ? 'btn-active' : ''}`}
                  style={{ padding: '0 6px', minHeight: 28 }}
                  onClick={() => setSpeed(sp)}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
