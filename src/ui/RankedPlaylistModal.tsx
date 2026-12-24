/**
 * Nasdaqia Tactics Online v1.19.0 — Ranked Playlists & Live Matchmaking Modal
 *
 * Dual-track Ranked Playlist selector:
 * - Paper Trading (`paper`): Ranked Skirmish vs. randomly rolled, Share-scaled AI across
 *   Small-Cap ($24), Mid-Cap ($48), and Large-Cap ($72) map pools.
 * - Trading Rank (`trading`): Live Ranked Online Matchmaking pairing players by Trading Rank
 *   across Small-Cap, Mid-Cap, and Large-Cap playlists via Firestore + PeerJS.
 *   Supports locking matchmaking to a featured limited-time board from `LIMITED_TIME_BOARDS`.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RANKED_PLAYLISTS,
  getActiveLimitedTimeBoards,
  getLimitedTimeBoardByMapId,
  getScaledAiPoolForShares,
  isMapAvailableNow,
  type MatchTierId,
} from '../core';
import { useGameStore } from '../state/gameStore';
import { useDialogA11y } from './useDialogA11y';

function formatElapsed(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatSearchWindow(windowShares: number): string {
  if (windowShares >= 10000) return 'Any Rank';
  return `±${windowShares.toLocaleString('en-US')} Shares`;
}

export const RankedPlaylistModal: React.FC = () => {
  const {
    data,
    rankedPlaylistModalTrack,
    rankedPlaylistFeaturedMapId,
    rankedPlaylistFeaturedMapIds,
    clearRankedPlaylistFeaturedMap,
    closeRankedPlaylist,
    setRankingsModalOpen,
    rankState,
    rankingConfig,
    paperRankBadge,
    tradingRankBadge,
    startRankedSkirmish,
    authUser,
    authLoading,
    rankedQueueState,
    startRankedOnlineQueue,
    cancelRankedOnlineQueue,
    activeSeasonalEvent,
  } = useGameStore();

  const [selectedTier, setSelectedTier] = useState<MatchTierId>('medium_ranked');
  const modalCardRef = useRef<HTMLDivElement | null>(null);

  const featuredBoards = useMemo(() => {
    const ids =
      rankedPlaylistFeaturedMapIds.length > 0
        ? rankedPlaylistFeaturedMapIds
        : rankedPlaylistFeaturedMapId
          ? [rankedPlaylistFeaturedMapId]
          : [];
    return ids
      .map((id) => getLimitedTimeBoardByMapId(id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b));
  }, [rankedPlaylistFeaturedMapId, rankedPlaylistFeaturedMapIds]);
  const featuredBoard = featuredBoards[0] ?? null;

  useEffect(() => {
    if (featuredBoard) {
      setSelectedTier(featuredBoard.tier);
    }
  }, [featuredBoard]);

  useDialogA11y({
    open: Boolean(rankedPlaylistModalTrack),
    onClose: closeRankedPlaylist,
    containerRef: modalCardRef,
  });

  const mapsByTier = useMemo(() => {
    const grouped: Record<MatchTierId, Array<{ mapId: string; name: string }>> = {
      small: [],
      medium_ranked: [],
      large: [],
    };
    if (!data) return grouped;
    for (const m of data.mapIndex.maps) {
      if (grouped[m.tier] && isMapAvailableNow(m)) {
        grouped[m.tier].push({ mapId: m.map_id, name: m.name });
      }
    }
    return grouped;
  }, [data]);

  const activeLimitedBoards = useMemo(() => getActiveLimitedTimeBoards(), []);

  const aiPool = useMemo(
    () => getScaledAiPoolForShares(rankState.paper.shares, rankingConfig),
    [rankState.paper.shares, rankingConfig]
  );

  if (!rankedPlaylistModalTrack) return null;

  const isPaper = rankedPlaylistModalTrack === 'paper';
  const badge = isPaper ? paperRankBadge : tradingRankBadge;
  const lockedBoards = !isPaper ? featuredBoards : [];
  const lockedBoard = lockedBoards.length === 1 ? lockedBoards[0] : null;
  const lockedMapIdSet = new Set(lockedBoards.map((b) => b.mapId));
  const lockedTierSet = new Set(lockedBoards.map((b) => b.tier));
  const isRotationLocked = lockedBoards.length > 1;
  const aiBracketLabel =
    aiPool.length >= 2
      ? `${aiPool[0].opponent.label} (${aiPool[0].opponent.shares.toLocaleString('en-US')}) – ${aiPool[aiPool.length - 1].opponent.label} (${aiPool[aiPool.length - 1].opponent.shares.toLocaleString('en-US')})`
      : aiPool[0]
        ? `${aiPool[0].opponent.label} (${aiPool[0].opponent.shares.toLocaleString('en-US')})`
        : 'Auto-Scaled AI';

  const isSearching = !isPaper && rankedQueueState.status === 'searching';
  const isMatchedOrConnecting =
    !isPaper &&
    (rankedQueueState.status === 'matched' || rankedQueueState.status === 'connecting');
  const queueBusy = isSearching || isMatchedOrConnecting;

  const rotationLabel = (() => {
    const smallCapMaps = mapsByTier.small;
    const midCapMaps = mapsByTier.medium_ranked;
    const largeCapMaps = mapsByTier.large;
    if (smallCapMaps.length <= 3 && midCapMaps.length <= 3 && largeCapMaps.length <= 3) {
      return '3-MAP ROTATION PER CAP';
    }
    const activeSeasonalMaps = activeLimitedBoards.filter(
      (b) =>
        smallCapMaps.some((m) => m.mapId === b.mapId) ||
        midCapMaps.some((m) => m.mapId === b.mapId) ||
        largeCapMaps.some((m) => m.mapId === b.mapId)
    );
    const uniqueLabels = Array.from(new Set(activeSeasonalMaps.map((b) => b.playlistEventLabel)));
    const prefix = uniqueLabels.length === 1 ? uniqueLabels[0] : 'SEASONAL EVENT';
    const parts: string[] = [];
    if (smallCapMaps.length > 3) parts.push(`${smallCapMaps.length} SMALL`);
    if (midCapMaps.length > 3) parts.push(`${midCapMaps.length} MID`);
    if (largeCapMaps.length > 3) parts.push(`${largeCapMaps.length} LARGE`);
    if (parts.length === 1) {
      const cap =
        smallCapMaps.length > 3 ? 'SMALL-CAP' : largeCapMaps.length > 3 ? 'LARGE-CAP' : 'MID-CAP';
      return `${prefix} · ${parts[0].split(' ')[0]} MAPS IN ${cap}`;
    }
    return `${prefix} · ${parts.join(' / ')}`;
  })();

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
      <div ref={modalCardRef} className="modal-card ranked-playlist-card" style={{ maxWidth: 660 }}>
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
                <span className="pill pill-bull" data-testid="ranked-online-live-pill">
                  LIVE MATCHMAKING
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
          {(lockedBoard || isRotationLocked) && (
            <div
              className="ranked-featured-board-callout"
              data-testid="ranked-featured-board-callout"
            >
              <div className="ranked-featured-board-copy">
                <span className="pill pill-hype">
                  {isRotationLocked ? 'LIMITED-TIME ROTATION LOCKED' : 'LIMITED-TIME ARENA LOCKED'}
                </span>
                <span>
                  {isRotationLocked ? (
                    <>
                      Random match between{' '}
                      {lockedBoards.map((b, idx) => (
                        <React.Fragment key={b.id}>
                          {idx > 0 && (idx === lockedBoards.length - 1 ? ' and ' : ', ')}
                          <strong>{b.title}</strong> ({b.sizeBadge})
                        </React.Fragment>
                      ))}
                      .
                    </>
                  ) : (
                    <>
                      Matchmaking locked to <strong>{lockedBoard!.title}</strong> ({lockedBoard!.sizeBadge}).
                    </>
                  )}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-touch"
                data-testid="ranked-featured-clear-btn"
                disabled={queueBusy}
                onClick={clearRankedPlaylistFeaturedMap}
              >
                All Playlists
              </button>
            </div>
          )}

          {activeSeasonalEvent && (
            <div className="seasonal-event-strip" data-testid="ranked-playlist-2x-banner">
              <span className="pill pill-hype">
                NEW YEAR&apos;S 2027 · {activeSeasonalEvent.sharesMultiplier}× SHARES ACTIVE
              </span>
              <span>
                Win Ranked matches on <strong>Midnight Countdown Plaza</strong> (Dec 31 – Jan 1) for {activeSeasonalEvent.sharesMultiplier}× Shares.
              </span>
            </div>
          )}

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

          {/* Track-Specific Callout / Live Matchmaking Queue Panel */}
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
              className={`ranked-playlist-callout ranked-queue-status ${
                isSearching
                  ? 'is-searching'
                  : isMatchedOrConnecting
                    ? 'is-matched'
                    : rankedQueueState.status === 'error'
                      ? 'is-error'
                      : 'is-live'
              }`}
              data-testid="ranked-online-queue-panel"
            >
              {isSearching ? (
                <>
                  <div className="ranked-playlist-callout-row">
                    <div className="ranked-queue-status-head">
                      <span className="ranked-queue-pulse" aria-hidden="true" />
                      <strong className="font-display" style={{ fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                        SEARCHING FOR OPPONENT…
                      </strong>
                    </div>
                    <div className="ranked-queue-metrics font-mono tnum">
                      <span className="pill pill-hype">
                        {formatElapsed(rankedQueueState.elapsedSec)}
                      </span>
                      <span className="pill pill-flat">
                        {formatSearchWindow(rankedQueueState.searchWindow)}
                      </span>
                    </div>
                  </div>
                  <div className="ranked-queue-search-foot">
                    <span className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.4 }}>
                      Scanning Trading Rank queue — search window widens automatically at 15s, 30s, and 45s.
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-touch text-danger"
                      data-testid="ranked-online-cancel-btn"
                      onClick={() => void cancelRankedOnlineQueue()}
                    >
                      Cancel Queue
                    </button>
                  </div>
                </>
              ) : isMatchedOrConnecting ? (
                <>
                  <div className="ranked-playlist-callout-row">
                    <div className="ranked-queue-status-head">
                      <span className="ranked-queue-pulse is-bull" aria-hidden="true" />
                      <strong className="font-display" style={{ fontSize: '0.92rem', color: '#4ade80' }}>
                        MATCH FOUND · CONNECTING PEERJS ROOM…
                      </strong>
                    </div>
                    {rankedQueueState.roomCode && (
                      <span className="pill pill-bull font-mono">
                        ROOM {rankedQueueState.roomCode}
                      </span>
                    )}
                  </div>
                  <div className="ranked-queue-opponent font-mono tnum">
                    <span>
                      Opponent:{' '}
                      <strong className="text-primary">
                        @{rankedQueueState.opponentHandle ?? 'Trader'}
                      </strong>
                    </span>
                    {rankedQueueState.opponentShares !== null && (
                      <span className="text-secondary">
                        {rankedQueueState.opponentShares.toLocaleString('en-US')} Shares
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="ranked-playlist-callout-row">
                    <strong className="font-display" style={{ fontSize: '0.9rem', color: '#4ade80' }}>
                      SKILL-BASED MATCHMAKING · LIVE
                    </strong>
                    <span className="pill pill-hype">TRADING RANK ONLY</span>
                  </div>
                  <div className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.45 }}>
                    Fast queue pairing by <strong>Trading Rank (LIVE)</strong> Shares across{' '}
                    <strong>Small-Cap</strong>, <strong>Mid-Cap</strong>, and <strong>Large-Cap</strong>{' '}
                    playlists. Private <strong>Open Lobby</strong> rooms remain casual and unranked.
                  </div>
                  {rankedQueueState.status === 'error' && rankedQueueState.error && (
                    <div className="account-alert account-alert--error" role="alert" style={{ marginTop: 4 }}>
                      <span>{rankedQueueState.error}</span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 3 Cap Playlists: Small-Cap / Mid-Cap / Large-Cap */}
          <div>
            <div className="rail-section-title" style={{ marginBottom: 8 }}>
              <span>Select Cap Playlist</span>
              <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                {rotationLabel}
              </span>
            </div>
            <div className="ranked-playlist-grid">
              {RANKED_PLAYLISTS.map((pl) => {
                const isSelected = isRotationLocked
                  ? lockedTierSet.has(pl.id)
                  : selectedTier === pl.id;
                const mapEntries = mapsByTier[pl.id] ?? [];
                return (
                  <button
                    key={pl.id}
                    type="button"
                    data-testid={`ranked-playlist-${pl.id}`}
                    aria-pressed={isSelected}
                    disabled={queueBusy}
                    className={`ranked-playlist-tile ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => {
                      if (lockedBoards.length > 0 && !lockedTierSet.has(pl.id)) {
                        clearRankedPlaylistFeaturedMap();
                      } else if (isRotationLocked && lockedTierSet.has(pl.id)) {
                        clearRankedPlaylistFeaturedMap();
                      }
                      setSelectedTier(pl.id);
                    }}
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
                      {mapEntries.map((entry) => {
                        const limited = getLimitedTimeBoardByMapId(entry.mapId);
                        const isLockedTarget = lockedMapIdSet.has(entry.mapId);
                        return (
                          <span
                            key={entry.mapId}
                            data-testid={
                              limited
                                ? (limited.playlistChipTestId ?? 'ranked-seasonal-map-chip')
                                : undefined
                            }
                            className={`ranked-playlist-map-chip ${limited ? 'is-holiday' : ''} ${
                              isLockedTarget ? 'is-locked-target' : ''
                            }`}
                            style={
                              limited
                                ? {
                                    borderColor: isLockedTarget
                                      ? '#fde047'
                                      : 'rgba(250, 204, 21, 0.55)',
                                    color: '#fde047',
                                    background: isLockedTarget
                                      ? 'rgba(30, 58, 92, 0.92)'
                                      : 'rgba(16, 42, 68, 0.72)',
                                  }
                                : undefined
                            }
                          >
                            {entry.name}
                          </span>
                        );
                      })}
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
              Queue Ranked Skirmish
            </button>
          ) : isSearching ? (
            <button
              type="button"
              className="btn btn-sm btn-touch text-danger"
              data-testid="ranked-online-queue-btn"
              onClick={() => void cancelRankedOnlineQueue()}
            >
              Cancel Queue
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-hype btn-touch"
              data-testid="ranked-online-queue-btn"
              disabled={isMatchedOrConnecting || authLoading}
              onClick={() =>
                void startRankedOnlineQueue(
                  selectedTier,
                  lockedBoard?.mapId,
                  isRotationLocked
                    ? lockedBoards.map((b) => ({ playlistId: b.tier, mapId: b.mapId }))
                    : undefined
                )
              }
            >
              {isMatchedOrConnecting
                ? 'Connecting…'
                : !authUser
                  ? 'Sign In to Queue'
                  : isRotationLocked
                    ? 'Find Match · Holiday Rotation'
                    : lockedBoard
                      ? `Find Match · ${lockedBoard.title}`
                      : 'Find Ranked Match'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
