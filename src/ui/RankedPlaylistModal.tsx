/**
 * Nasdaqia Tactics Online v1.7 — Ranked Playlists Modal
 *
 * Dual-track Ranked Playlist selector:
 * - Paper Trading (`paper`): Ranked Skirmish vs. randomly rolled, Share-scaled AI across
 *   Small-Cap ($24), Mid-Cap ($48), and Large-Cap ($72) map pools.
 * - Trading Rank (`trading`): Ranked Online Matchmaking (Coming Soon) pairing players
 *   by Trading Rank across Small-Cap, Mid-Cap, and Large-Cap playlists.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  RANKED_PLAYLISTS,
  getScaledAiPoolForShares,
  type MatchTierId,
} from '../core';
import { useGameStore } from '../state/gameStore';

export const RankedPlaylistModal: React.FC = () => {
  const {
    data,
    rankedPlaylistModalTrack,
    closeRankedPlaylist,
    setRankingsModalOpen,
    rankState,
    rankingConfig,
    paperRankBadge,
    tradingRankBadge,
    startRankedSkirmish,
  } = useGameStore();

  const [selectedTier, setSelectedTier] = useState<MatchTierId>('medium_ranked');

  useEffect(() => {
    if (!rankedPlaylistModalTrack) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRankedPlaylist();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rankedPlaylistModalTrack, closeRankedPlaylist]);

  const mapsByTier = useMemo(() => {
    const grouped: Record<MatchTierId, string[]> = {
      small: [],
      medium_ranked: [],
      large: [],
    };
    if (!data) return grouped;
    for (const m of data.mapIndex.maps) {
      if (grouped[m.tier]) {
        grouped[m.tier].push(m.name);
      }
    }
    return grouped;
  }, [data]);

  const aiPool = useMemo(
    () => getScaledAiPoolForShares(rankState.paper.shares, rankingConfig),
    [rankState.paper.shares, rankingConfig]
  );

  if (!rankedPlaylistModalTrack) return null;

  const isPaper = rankedPlaylistModalTrack === 'paper';
  const badge = isPaper ? paperRankBadge : tradingRankBadge;
  const aiBracketLabel =
    aiPool.length >= 2
      ? `${aiPool[0].opponent.label} (${aiPool[0].opponent.shares.toLocaleString('en-US')}) – ${aiPool[aiPool.length - 1].opponent.label} (${aiPool[aiPool.length - 1].opponent.shares.toLocaleString('en-US')})`
      : aiPool[0]
        ? `${aiPool[0].opponent.label} (${aiPool[0].opponent.shares.toLocaleString('en-US')})`
        : 'Auto-Scaled AI';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ranked-playlist-title"
      data-testid="ranked-playlist-modal"
      data-track={rankedPlaylistModalTrack}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeRankedPlaylist();
      }}
    >
      <div className="modal-card ranked-playlist-card" style={{ maxWidth: 660 }}>
        <div className="modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2
                id="ranked-playlist-title"
                className="font-display"
                style={{ margin: 0, fontSize: '1.18rem' }}
              >
                {isPaper ? 'RANKED SKIRMISH' : 'RANKED ONLINE'}
              </h2>
              {isPaper ? (
                <span className="pill pill-indigo">PAPER TRADING · SIM</span>
              ) : (
                <span className="pill pill-warn" data-testid="ranked-online-soon-pill">
                  COMING SOON
                </span>
              )}
            </div>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)', marginTop: 2 }}>
              {isPaper
                ? 'Rank up Paper Trading Shares · Random AI scaled to your rank'
                : 'Fast skill-based matchmaking · Exclusive path to Trading Rank (LIVE)'}
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={closeRankedPlaylist}
            aria-label="Close ranked playlists"
          >
            ×
          </button>
        </div>

        <div className="modal-body">
          {/* Current Rank Status Strip */}
          <button
            type="button"
            className="rank-lobby-strip"
            data-testid="ranked-playlist-status-strip"
            style={{ ['--rank-pill-color' as string]: badge.tierColor }}
            onClick={() => {
              closeRankedPlaylist();
              setRankingsModalOpen(true);
            }}
          >
            <span className="rank-lobby-strip-left">
              <span className="title-rank-dot" aria-hidden="true" />
              <span className="font-mono" style={{ fontSize: 'var(--type-micro)', color: 'var(--text-muted)' }}>
                {isPaper ? 'PAPER TRADING · SIM' : `TRADING RANK · LIVE · ${rankState.seasonId}`}
              </span>
              <strong className="font-display" style={{ fontSize: '0.94rem' }}>
                {badge.tierName}
                {badge.inPlacement
                  ? ` (${badge.placementsCompleted}/${badge.placementsRequired})`
                  : ''}
              </strong>
            </span>
            <span className="rank-lobby-strip-right font-mono tnum">
              <span>{badge.sharesFormatted}</span>
              <span className="text-secondary">View Ladder →</span>
            </span>
          </button>

          {/* Track-Specific Callout */}
          {isPaper ? (
            <div className="ranked-playlist-callout" data-testid="ranked-skirmish-ai-bracket">
              <div className="ranked-playlist-callout-row">
                <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                  AUTO-SCALED AI BRACKET
                </span>
                <strong className="font-mono tnum" style={{ fontSize: 'var(--type-micro)', color: 'var(--accent-primary-hover)' }}>
                  {aiBracketLabel}
                </strong>
              </div>
              <div className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.4 }}>
                Opponent difficulty and arena are rolled automatically from your selected cap pool using canonical live market rules.
              </div>
            </div>
          ) : (
            <div
              className="ranked-playlist-callout ranked-playlist-callout--soon"
              data-testid="ranked-online-coming-soon"
            >
              <div className="ranked-playlist-callout-row">
                <strong className="font-display" style={{ fontSize: '0.9rem', color: 'var(--hype-primary)' }}>
                  SKILL-BASED MATCHMAKING — COMING SOON
                </strong>
                <span className="pill pill-hype">TRADING RANK ONLY</span>
              </div>
              <div className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.45 }}>
                Ranked Online will pair you quickly with players near your <strong>Trading Rank (LIVE)</strong> Shares. Players can only rank up Trading Rank in these Ranked Playlists — private <strong>Open Lobby</strong> rooms remain casual and unranked.
              </div>
            </div>
          )}

          {/* 3 Cap Playlists: Small-Cap / Mid-Cap / Large-Cap */}
          <div>
            <div className="rail-section-title" style={{ marginBottom: 8 }}>
              <span>Select Cap Playlist</span>
              <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                3-MAP ROTATION PER CAP
              </span>
            </div>
            <div className="ranked-playlist-grid">
              {RANKED_PLAYLISTS.map((pl) => {
                const isSelected = selectedTier === pl.id;
                const mapNames = mapsByTier[pl.id] ?? [];
                return (
                  <button
                    key={pl.id}
                    type="button"
                    data-testid={`ranked-playlist-${pl.id}`}
                    aria-pressed={isSelected}
                    className={`ranked-playlist-tile ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedTier(pl.id)}
                  >
                    <div className="ranked-playlist-tile-head">
                      <span className="ranked-playlist-name font-display">{pl.name}</span>
                      <span className="pill pill-indigo tnum">{pl.cap}</span>
                    </div>
                    <div className="ranked-playlist-meta font-mono tnum">
                      <span>{pl.size}</span>
                      {pl.recommended && <span className="pill pill-bull">STANDARD</span>}
                      {!isPaper && (
                        <span className="text-muted">{pl.tradingWeightPct}% Shares</span>
                      )}
                    </div>
                    <div className="ranked-playlist-sub text-secondary">{pl.subtitle}</div>
                    <div className="ranked-playlist-maps font-mono">
                      {mapNames.map((name) => (
                        <span key={name} className="ranked-playlist-map-chip">
                          {name}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-sm btn-touch"
            onClick={closeRankedPlaylist}
          >
            {isPaper ? 'Cancel' : 'Close'}
          </button>
          {isPaper ? (
            <button
              type="button"
              className="btn btn-cta btn-touch"
              data-testid="ranked-playlist-start-btn"
              onClick={() => void startRankedSkirmish(selectedTier)}
            >
              Queue Ranked Skirmish ▶
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-hype btn-touch"
              data-testid="ranked-online-soon-btn"
              disabled
              style={{ opacity: 0.55, cursor: 'not-allowed' }}
            >
              Find Ranked Match (Coming Soon)
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
