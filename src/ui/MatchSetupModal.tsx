/**
 * Nasdaqia Tactics Online v1 — Match Setup Modal
 * Tier selector (Small/Medium/Large), map picker w/ Day/Night thumbnails & music genre badge,
 * AI difficulty, market visibility mode, v1.1+ terrain toggle, VIX Hazards, Neutral Market.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import type { MusicTrackEntry } from '../audio/AudioEngine';
import {
  assetUrl,
  getLimitedTimeBoardByMapId,
  getLimitedTimeBoardBySeasonalKey,
  isMapAvailableNow,
} from '../core';
import type { MatchTierId } from '../core';
import type { AIDifficulty } from '../state/aiBridge';
import { useGameStore } from '../state/gameStore';
import { useDialogA11y } from './useDialogA11y';

const TIER_INFO: ReadonlyArray<{ id: MatchTierId; label: string; cap: string; sub: string }> = [
  { id: 'small', label: 'Small', cap: '$24', sub: '16×16 · 0 Exec · 0 Sig' },
  { id: 'medium_ranked', label: 'Medium Ranked', cap: '$48', sub: '18×20 · 1 Exec · 1 Sig' },
  { id: 'large', label: 'Large', cap: '$72', sub: '24×24 · 2 Exec · 1 Sig' },
];

const AI_OPTIONS: ReadonlyArray<{ id: AIDifficulty; label: string; sub: string }> = [
  { id: 'easy', label: 'Easy', sub: 'Intern · 900' },
  { id: 'standard', label: 'Standard', sub: 'Analyst · 1,200' },
  { id: 'quant_pro', label: 'Quant-Pro', sub: 'Quant · 1,550' },
  { id: 'grandmaster', label: 'Grandmaster', sub: 'GM · 1,900' },
];

export const MatchSetupModal: React.FC = () => {
  const {
    data,
    mapThemes,
    setupModalOpen,
    setSetupModalOpen,
    setRankingsModalOpen,
    paperRankBadge,
    setupConfig,
    setSetupConfig,
    startMatch,
  } = useGameStore();

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const [thumbMode, setThumbMode] = useState<'day' | 'night'>('day');
  const [tracks, setTracks] = useState<MusicTrackEntry[]>(() => audioEngine.getMusicTracks());

  useDialogA11y({
    open: setupModalOpen && Boolean(data),
    onClose: () => setSetupModalOpen(false),
    containerRef: modalCardRef,
  });

  useEffect(() => {
    if (!setupModalOpen) return;
    void audioEngine.loadManifests().then(() => {
      setTracks(audioEngine.getMusicTracks());
    });
  }, [setupModalOpen]);

  useEffect(() => {
    if (!setupModalOpen) return;
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [setupModalOpen, setupConfig.tier]);

  const mapsInTier = useMemo(() => {
    if (!data) return [];
    return data.mapIndex.maps.filter((m) => m.tier === setupConfig.tier && isMapAvailableNow(m));
  }, [data, setupConfig.tier]);

  const selectedMap = useMemo(() => {
    if (!data) return null;
    return mapsInTier.find((m) => m.map_id === setupConfig.mapId) ?? mapsInTier[0] ?? null;
  }, [data, setupConfig.mapId, mapsInTier]);

  const musicByMap = useMemo(() => {
    const out: Record<string, { genre: string; hasChoir: boolean; bpm: number; title: string }> = {};
    for (const t of tracks) {
      if (t.mapId) {
        out[t.mapId] = { genre: t.genre, hasChoir: t.hasChoir, bpm: t.bpm, title: t.title };
      }
    }
    return out;
  }, [tracks]);

  if (!setupModalOpen || !data) return null;

  const handleSelectTier = (tier: MatchTierId) => {
    const firstMap = data.mapIndex.maps.find((m) => m.tier === tier && isMapAvailableNow(m));
    setSetupConfig({
      tier,
      mapId: firstMap ? firstMap.map_id : setupConfig.mapId,
    });
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-setup-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setSetupModalOpen(false);
      }}
    >
      <div ref={modalCardRef} className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="match-setup-title" className="font-display" style={{ margin: 0, fontSize: '1.2rem' }}>
              MATCH SETUP — {setupConfig.mode === 'hotseat' ? 'LOCAL HOTSEAT' : 'SKIRMISH / CUSTOM'}
            </h2>
            <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)' }}>
              Configure tier, arena, AI difficulty, and canon ruleset flags
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => setSetupModalOpen(false)}
            aria-label="Close match setup"
          >
            ×
          </button>
        </div>

        <div className="modal-body" ref={bodyRef}>
          {/* Tier Selector */}
          <div>
            <div className="rail-section-title" style={{ marginBottom: 6 }}>
              <span>Match Tier &amp; Funding Cap</span>
            </div>
            <div className="tier-picker-grid">
              {TIER_INFO.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`btn btn-touch ${setupConfig.tier === t.id ? 'btn-active' : ''}`}
                  style={{ flexDirection: 'column', minHeight: 54, padding: '6px 8px', gap: 2 }}
                  onClick={() => handleSelectTier(t.id)}
                >
                  <span className="font-display">
                    {t.label} <strong className="text-hype tnum">{t.cap}</strong>
                  </span>
                  <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                    {t.sub}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Map Selector */}
          <div>
            <div className="rail-section-title" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
              <span>Arena Selector ({mapsInTier.length} Maps)</span>
              <div style={{ display: 'inline-flex', gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${thumbMode === 'day' ? 'btn-active' : ''}`}
                  onClick={() => setThumbMode('day')}
                >
                  Day
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${thumbMode === 'night' ? 'btn-active' : ''}`}
                  onClick={() => setThumbMode('night')}
                >
                  Night
                </button>
              </div>
            </div>
            <div className="map-picker-grid">
              {mapsInTier.map((m) => {
                const theme = mapThemes?.maps[m.map_id];
                const thumb = theme
                  ? assetUrl(thumbMode === 'day' ? theme.dayBackdrop : theme.nightBackdrop)
                  : '';
                const track = musicByMap[m.map_id];
                const isSelected = (selectedMap?.map_id ?? setupConfig.mapId) === m.map_id;
                return (
                  <button
                    key={m.map_id}
                    type="button"
                    className={`map-thumb-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSetupConfig({ mapId: m.map_id })}
                  >
                    <div className="map-thumb-wrap">
                      {thumb && <img src={thumb} alt={`${m.name} (${thumbMode})`} className="map-thumb-img" />}
                      <div className="map-thumb-badges">
                        <span
                          className={`pill ${thumbMode === 'day' ? 'pill-warn' : 'pill-indigo'}`}
                          style={{ background: 'rgba(9, 14, 26, 0.85)' }}
                        >
                          {thumbMode === 'day' ? 'DAY' : 'NIGHT'}
                        </span>
                        {(() => {
                          if (!m.seasonal) return null;
                          const limitedBoard =
                            getLimitedTimeBoardByMapId(m.map_id) ??
                            getLimitedTimeBoardBySeasonalKey(m.seasonal);
                          if (!limitedBoard) return null;
                          return (
                            <span
                              className="pill pill-hype"
                              data-testid="map-seasonal-badge"
                              style={{ background: 'rgba(9, 14, 26, 0.9)' }}
                            >
                              {limitedBoard.shortBadge}
                            </span>
                          );
                        })()}
                        {isSelected && (
                          <span className="pill pill-bull" style={{ background: 'rgba(9, 14, 26, 0.9)' }}>
                            SELECTED
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="map-thumb-meta">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                        <strong className="font-display" style={{ fontSize: '0.88rem' }}>
                          {m.name}
                        </strong>
                        <span className="pill pill-flat tnum">
                          {m.cols}×{m.rows}
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {track && (
                          <span className="pill pill-indigo tnum">
                            {track.bpm} BPM
                          </span>
                        )}
                        {track?.hasChoir && (
                          <span className="pill pill-hype">Choir</span>
                        )}
                      </div>
                      <span className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.25 }}>
                        {track?.genre ?? m.hazard_type.replace('hazard_', '')}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Difficulty & Market Mode */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
            <div>
              <div className="rail-section-title" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                <span>AI Difficulty (Casual Skirmish)</span>
                <button
                  type="button"
                  className="rank-inline-link font-mono tnum"
                  onClick={() => {
                    setSetupModalOpen(false);
                    setRankingsModalOpen(true);
                  }}
                >
                  {paperRankBadge.shares.toLocaleString('en-US')} Shares · Ladder →
                </button>
              </div>
              <div className="rank-ai-btn-grid">
                {AI_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`btn btn-sm btn-touch rank-ai-opt-btn ${setupConfig.difficulty === opt.id ? 'btn-active' : ''}`}
                    onClick={() => setSetupConfig({ difficulty: opt.id })}
                  >
                    <span>{opt.label}</span>
                    <span className="rank-ai-opt-sub font-mono tnum">{opt.sub}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="rail-section-title" style={{ marginBottom: 6 }}>
                Lighting &amp; Forecast Mode
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm btn-touch ${setupConfig.marketMode === 'auto' ? 'btn-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setSetupConfig({ marketMode: 'auto' })}
                >
                  Auto
                </button>
                <button
                  type="button"
                  className={`btn btn-sm btn-touch ${setupConfig.marketMode === 'open' ? 'btn-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setSetupConfig({ marketMode: 'open' })}
                >
                  Open Market
                </button>
                <button
                  type="button"
                  className={`btn btn-sm btn-touch ${setupConfig.marketMode === 'fow' ? 'btn-active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => setSetupConfig({ marketMode: 'fow' })}
                >
                  Forecast of War
                </button>
              </div>
            </div>
          </div>

          {/* Ruleset Toggles */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: '10px 12px', background: 'var(--surface-inset)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-hairline)', justifyContent: 'space-between' }}>
            <div className="toggle-row" style={{ justifyContent: 'flex-start', gap: 10, padding: '2px 0' }}>
              <button
                type="button"
                role="switch"
                aria-label="v1.1+ Terrain"
                aria-checked={setupConfig.enableV11Terrain}
                className={`toggle-switch ${setupConfig.enableV11Terrain ? 'is-on' : ''}`}
                onClick={() => setSetupConfig({ enableV11Terrain: !setupConfig.enableV11Terrain })}
              />
              <span>v1.1+ Terrain</span>
            </div>
            <div className="toggle-row" style={{ justifyContent: 'flex-start', gap: 10, padding: '2px 0' }}>
              <button
                type="button"
                role="switch"
                aria-label="VIX Volatility Rifts"
                aria-checked={setupConfig.enableVixHazards}
                className={`toggle-switch ${setupConfig.enableVixHazards ? 'is-on' : ''}`}
                onClick={() => setSetupConfig({ enableVixHazards: !setupConfig.enableVixHazards })}
              />
              <span>VIX Volatility Rifts</span>
            </div>
            <div className="toggle-row" style={{ justifyContent: 'flex-start', gap: 10, padding: '2px 0' }}>
              <button
                type="button"
                role="switch"
                aria-label="Neutral Market (0/0)"
                aria-checked={setupConfig.neutralMarketMode}
                className={`toggle-switch ${setupConfig.neutralMarketMode ? 'is-on' : ''}`}
                onClick={() => setSetupConfig({ neutralMarketMode: !setupConfig.neutralMarketMode })}
              />
              <span>Neutral Market (0/0)</span>
            </div>
          </div>
        </div>

        <div className="modal-footer modal-footer--split">
          {selectedMap && (
            <div className="modal-footer-hint" title={`Arena: ${selectedMap.name}`}>
              Arena: <strong className="text-primary">{selectedMap.name}</strong>
            </div>
          )}
          <div className="modal-footer-actions">
            <button type="button" className="btn btn-touch" onClick={() => setSetupModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-cta btn-touch"
              style={{ minHeight: 44 }}
              onClick={() =>
                void startMatch({
                  tier: setupConfig.tier,
                  mapId: selectedMap?.map_id ?? setupConfig.mapId,
                })
              }
            >
              Enter Blind Pick
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
