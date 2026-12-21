/**
 * Nasdaqia Tactics Online v1.8 — Dual Ranking Tiers & Global Leaderboards Modal ("Shares" System)
 *
 * Displays:
 * - 3-tab switcher: Paper Trading Rank (PvE / SIM), Trading Rank (PvP / LIVE), and Global Leaderboard
 * - Hero rank card with custom Wall Street crest, Shares balance, Peak Shares,
 *   W-L-D record, Bull Run / Bear Market streak badge, and next-tier progress bar
 * - Full 7-Tier Wall Street Ladder (Retail -> Market Maker) with current highlight
 * - Global Top-50 Leaderboard panel with Paper/Trading sub-toggle & Google Sign-In prompt
 */

import React, { useEffect, useState } from 'react';
import { APP_VERSION_LABEL, formatShares, type RankTierId, type RankingTrackId } from '../core';
import { useGameStore } from '../state/gameStore';

type RankingsModalTab = RankingTrackId | 'leaderboard';

function formatTierRange(minShares: number, maxShares: number | null): string {
  const minStr = minShares.toLocaleString('en-US');
  if (maxShares === null) return `${minStr}+`;
  return `${minStr} – ${maxShares.toLocaleString('en-US')}`;
}

const RankCrestSvg: React.FC<{ color: string; size?: number }> = ({ color, size = 44 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    fill="none"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    <path
      d="M24 4L41 12.5V25.5C41 34.4 33.8 41.3 24 44.5C14.2 41.3 7 34.4 7 25.5V12.5L24 4Z"
      fill="rgba(9, 14, 26, 0.9)"
      stroke={color}
      strokeWidth="2.4"
    />
    <path
      d="M15 29.5L21 23L25.5 26.5L33 17.5"
      stroke={color}
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M28.5 17.5H33V22"
      stroke={color}
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const RankingsModal: React.FC = () => {
  const {
    rankingsModalOpen,
    setRankingsModalOpen,
    rankState,
    rankingConfig,
    paperRankBadge,
    tradingRankBadge,
    authUser,
    authLoading,
    authPopupFallbackUrl,
    signInWithGoogle,
    leaderboardPaper,
    leaderboardTrading,
    leaderboardLoading,
    leaderboardError,
    refreshLeaderboards,
    activeSeasonalEvent,
  } = useGameStore();

  const [activeTab, setActiveTab] = useState<RankingsModalTab>(() =>
    rankState.trading.gamesPlayed > 0 ? 'trading' : 'paper'
  );
  const [lbTrack, setLbTrack] = useState<RankingTrackId>('trading');

  useEffect(() => {
    if (!rankingsModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setRankingsModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rankingsModalOpen, setRankingsModalOpen]);

  useEffect(() => {
    if (!rankingsModalOpen || activeTab !== 'leaderboard' || !authUser) return;
    if (leaderboardPaper.length === 0 && leaderboardTrading.length === 0 && !leaderboardLoading) {
      void refreshLeaderboards();
    }
  }, [
    rankingsModalOpen,
    activeTab,
    authUser,
    leaderboardPaper.length,
    leaderboardTrading.length,
    leaderboardLoading,
    refreshLeaderboards,
  ]);

  if (!rankingsModalOpen) return null;

  const activeTrack: RankingTrackId = activeTab === 'trading' ? 'trading' : 'paper';
  const badge = activeTrack === 'trading' ? tradingRankBadge : paperRankBadge;
  const trackData = activeTrack === 'trading' ? rankState.trading : rankState.paper;
  const aiList = [
    rankingConfig.aiOpponents.intern,
    rankingConfig.aiOpponents.analyst,
    rankingConfig.aiOpponents.quant,
    rankingConfig.aiOpponents.grandmaster,
  ];

  const tierById = new Map(rankingConfig.tiers.map((t) => [t.id as RankTierId, t]));
  const lbEntries = lbTrack === 'trading' ? leaderboardTrading : leaderboardPaper;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rankings-modal-title"
      data-testid="rankings-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) setRankingsModalOpen(false);
      }}
    >
      <div className="modal-card rankings-modal-card" style={{ maxWidth: 680 }}>
        <div className="modal-header">
          <div>
            <h2
              id="rankings-modal-title"
              className="font-display"
              style={{ margin: 0, fontSize: '1.18rem' }}
            >
              WALL STREET RANKING TIERS
            </h2>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              Dual Shares Ladder &amp; Global Leaderboards · Season {rankState.seasonId} · {APP_VERSION_LABEL}
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => setRankingsModalOpen(false)}
            aria-label="Close ranking tiers"
          >
            ×
          </button>
        </div>

        <div className="modal-body rankings-modal-body">
          {activeSeasonalEvent && (
            <div className="seasonal-event-strip" data-testid="rankings-2x-banner">
              <span className="pill pill-hype">
                NEW YEAR&apos;S 2027 · {activeSeasonalEvent.sharesMultiplier}× SHARES ACTIVE
              </span>
              <span>
                Win Ranked matches on <strong>Midnight Countdown Plaza</strong> (Dec 31 – Jan 1) for {activeSeasonalEvent.sharesMultiplier}× Shares.
              </span>
            </div>
          )}

          {/* 3-Tab Switcher */}
          <div className="rank-track-tabs" role="tablist" aria-label="Ranking track switcher">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'paper'}
              data-testid="rank-tab-paper"
              className={`rank-track-tab ${activeTab === 'paper' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('paper')}
            >
              <span className="rank-track-tab-title">Paper Trading</span>
              <span className="pill pill-flat">SIM · AI</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'trading'}
              data-testid="rank-tab-trading"
              className={`rank-track-tab ${activeTab === 'trading' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('trading')}
            >
              <span className="rank-track-tab-title">Trading Rank</span>
              <span className="pill pill-hype">LIVE · PVP</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'leaderboard'}
              data-testid="rank-tab-leaderboard"
              className={`rank-track-tab ${activeTab === 'leaderboard' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('leaderboard')}
            >
              <span className="rank-track-tab-title">Leaderboard</span>
              <span className="pill pill-bull">TOP 50</span>
            </button>
          </div>

          {activeTab === 'leaderboard' ? (
            <section className="leaderboard-panel" data-testid="leaderboard-panel">
              {/* Sub-toggle & Refresh */}
              <div className="leaderboard-toolbar">
                <div className="leaderboard-track-toggle" role="group" aria-label="Leaderboard track">
                  <button
                    type="button"
                    data-testid="lb-track-paper"
                    className={`btn btn-sm btn-touch ${lbTrack === 'paper' ? 'btn-active' : ''}`}
                    onClick={() => setLbTrack('paper')}
                  >
                    Paper Trading (SIM)
                  </button>
                  <button
                    type="button"
                    data-testid="lb-track-trading"
                    className={`btn btn-sm btn-touch ${lbTrack === 'trading' ? 'btn-active' : ''}`}
                    onClick={() => setLbTrack('trading')}
                  >
                    Trading Rank (LIVE)
                  </button>
                </div>
                {authUser && (
                  <button
                    type="button"
                    className="btn btn-sm btn-touch leaderboard-refresh-btn"
                    disabled={leaderboardLoading}
                    onClick={() => void refreshLeaderboards()}
                  >
                    {leaderboardLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                )}
              </div>

              {!authUser ? (
                <div className="leaderboard-signin-callout">
                  <div className="font-display leaderboard-signin-title">
                    Global Wall Street Leaderboards
                  </div>
                  <p className="text-secondary leaderboard-signin-desc">
                    Sign in with Google to view global Wall Street Leaderboards and post your rank.
                  </p>
                  <div className="leaderboard-signin-actions">
                    <button
                      type="button"
                      className="btn btn-cta btn-touch"
                      data-testid="lb-signin-btn"
                      disabled={authLoading}
                      onClick={() => void signInWithGoogle()}
                    >
                      {authLoading ? 'Signing in…' : 'Sign in with Google'}
                    </button>
                    {authPopupFallbackUrl && (
                      <a
                        href={authPopupFallbackUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-sm btn-touch"
                        data-testid="auth-standalone-link"
                      >
                        Open in Browser to Sign In ↗
                      </a>
                    )}
                  </div>
                </div>
              ) : leaderboardError ? (
                <div className="account-alert account-alert--error" role="alert">
                  <span>{leaderboardError}</span>
                </div>
              ) : leaderboardLoading && lbEntries.length === 0 ? (
                <div className="leaderboard-empty font-mono text-muted">
                  Loading global Wall Street standings…
                </div>
              ) : lbEntries.length === 0 ? (
                <div className="leaderboard-empty font-mono text-muted">
                  No ranked traders on the{' '}
                  {lbTrack === 'trading' ? 'Trading Rank (LIVE)' : 'Paper Trading (SIM)'}{' '}
                  leaderboard yet. Complete a ranked match to claim #1!
                </div>
              ) : (
                <div className="leaderboard-list" role="table" aria-label="Global leaderboard top 50">
                  <div className="leaderboard-row leaderboard-row--head font-mono" role="row">
                    <span role="columnheader">#</span>
                    <span role="columnheader">Trader</span>
                    <span role="columnheader">Tier</span>
                    <span role="columnheader" className="leaderboard-col-num">Shares</span>
                    <span role="columnheader" className="leaderboard-col-num">W-L</span>
                    <span role="columnheader" className="leaderboard-col-goddess">Main</span>
                  </div>
                  {lbEntries.map((entry, idx) => {
                    const isSelf = entry.uid === authUser.uid;
                    const shares = lbTrack === 'trading' ? entry.tradingShares : entry.paperShares;
                    const tierId = lbTrack === 'trading' ? entry.tradingTierId : entry.paperTierId;
                    const wins = lbTrack === 'trading' ? entry.tradingWins : entry.paperWins;
                    const losses = lbTrack === 'trading' ? entry.tradingLosses : entry.paperLosses;
                    const tierMeta = tierById.get(tierId);
                    const tierColor = tierMeta?.color ?? '#94a3b8';
                    const tierName = tierMeta?.name ?? tierId;

                    return (
                      <div
                        key={entry.uid}
                        role="row"
                        className={`leaderboard-row tnum ${isSelf ? 'is-self' : ''}`}
                      >
                        <span role="cell" className="leaderboard-rank font-mono">
                          {idx + 1}
                        </span>
                        <span role="cell" className="leaderboard-handle">
                          <span className="leaderboard-handle-text">@{entry.traderHandle}</span>
                          {isSelf && <span className="leaderboard-you-badge font-mono">YOU</span>}
                        </span>
                        <span role="cell" className="leaderboard-tier">
                          <span
                            className="rank-tier-dot"
                            aria-hidden="true"
                            style={{ ['--tier-accent' as string]: tierColor }}
                          />
                          <span className="leaderboard-tier-name">{tierName}</span>
                        </span>
                        <span role="cell" className="leaderboard-col-num font-mono">
                          {shares.toLocaleString('en-US')}
                        </span>
                        <span role="cell" className="leaderboard-col-num font-mono text-secondary">
                          {wins}-{losses}
                        </span>
                        <span role="cell" className="leaderboard-col-goddess font-mono text-muted">
                          {entry.favoriteGoddess || '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <>
              {/* Hero Rank Card */}
              <section
                className="rank-hero-card"
                data-testid="rank-hero-card"
                data-track={activeTrack}
                style={{
                  ['--rank-tier-color' as string]: badge.tierColor,
                  ['--rank-bg' as string]: badge.theme.background,
                  ['--rank-border' as string]: badge.theme.border,
                }}
              >
                <div className="rank-hero-main">
                  <RankCrestSvg color={badge.tierColor} size={52} />
                  <div className="rank-hero-info">
                    <div className="rank-hero-eyebrow">
                      <span>{badge.trackLabel}</span>
                      <span className="rank-tag-chip">{badge.tag}</span>
                      {badge.streakLabel && (
                        <span
                          className={`pill ${badge.streak >= 3 ? 'pill-bull' : 'pill-danger'}`}
                          data-testid="rank-streak-pill"
                        >
                          {badge.streakLabel}
                        </span>
                      )}
                    </div>
                    <div className="rank-hero-tier-row">
                      <span className="rank-hero-tier-name" data-testid="rank-hero-tier-name">
                        {badge.tierName}
                      </span>
                      {badge.inPlacement && (
                        <span className="pill pill-warn tnum">
                          {badge.placementsCompleted}/{badge.placementsRequired} Matches
                        </span>
                      )}
                    </div>
                    <div className="rank-hero-shares-row tnum">
                      <strong data-testid="rank-hero-shares">{badge.sharesFormatted}</strong>
                      <span className="text-muted">
                        Peak {formatShares(badge.peakShares, rankingConfig)} ·{' '}
                        {trackData.wins}W-{trackData.losses}L
                        {trackData.draws > 0 ? `-${trackData.draws}D` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rank-progress-wrap">
                  <div className="rank-progress-labels font-mono">
                    <span>{badge.progress.currentTier.name}</span>
                    <span className="tnum">
                      {badge.progress.nextTier
                        ? `+${badge.progress.sharesToNext.toLocaleString('en-US')} Shares to ${badge.progress.nextTier.name}`
                        : 'TOP TIER · MARKET MAKER'}
                    </span>
                  </div>
                  <div className="rank-progress-track" aria-hidden="true">
                    <div
                      className="rank-progress-fill"
                      style={{ width: `${badge.progress.progressPct}%` }}
                    />
                  </div>
                </div>
              </section>

              {/* Full 7-Tier Wall Street Ladder */}
              <div>
                <div className="rail-section-title" style={{ marginBottom: 8 }}>
                  <span>7-Tier Wall Street Ladder</span>
                  <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                    SHARES THRESHOLDS
                  </span>
                </div>
                <div className="rank-tier-ladder" data-testid="rank-tier-ladder">
                  {rankingConfig.tiers.map((tier) => {
                    const isCurrent = badge.tierId === tier.id;
                    return (
                      <div
                        key={tier.id}
                        className={`rank-tier-row ${isCurrent ? 'is-current' : ''}`}
                        data-testid={`rank-tier-row-${tier.id}`}
                        style={{ ['--tier-accent' as string]: tier.color }}
                      >
                        <div className="rank-tier-row-left">
                          <span className="rank-tier-dot" aria-hidden="true" />
                          <div>
                            <div className="rank-tier-name">
                              <span>{tier.name}</span>
                              {isCurrent && (
                                <span className="rank-current-pill">
                                  {badge.inPlacement ? 'PROJECTED' : 'CURRENT'}
                                </span>
                              )}
                            </div>
                            <div className="rank-tier-flavor">{tier.flavor}</div>
                          </div>
                        </div>
                        <div className="rank-tier-range font-mono tnum">
                          {formatTierRange(tier.minShares, tier.maxShares)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Track Rules & Ratings */}
              {activeTrack === 'paper' ? (
                <div className="rank-rules-card">
                  <div className="rail-section-title" style={{ marginBottom: 6 }}>
                    AI Opponent Share Ratings
                  </div>
                  <div className="rank-ai-grid">
                    {aiList.map((ai) => (
                      <div key={ai.id} className="rank-ai-chip">
                        <span className="rank-ai-label">{ai.label}</span>
                        <span className="font-mono tnum text-secondary">
                          {formatShares(ai.shares, rankingConfig)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="rank-rules-foot">
                    Earned exclusively in <strong>Ranked Skirmish</strong> (Small-Cap / Mid-Cap / Large-Cap) vs. scaled random AI · Placement K=32 (first{' '}
                    {rankingConfig.tracks.paper.placementMatches} games), Standard K=16.
                  </div>
                </div>
              ) : (
                <div className="rank-rules-card">
                  <div className="rail-section-title" style={{ marginBottom: 6 }}>
                    Season {rankState.seasonId} Rules &amp; Guardrails
                  </div>
                  <ul className="rank-rules-list">
                    <li>
                      <strong>Ranked Online Playlists (Live):</strong> Earned exclusively in{' '}
                      <strong>Small-Cap</strong>, <strong>Mid-Cap</strong>, and <strong>Large-Cap</strong>{' '}
                      Ranked Online matchmaking; private Open Lobby rooms are casual/unranked.
                    </li>
                    <li>
                      <strong>IPO Placement:</strong> First {rankingConfig.tracks.trading.placementMatches}{' '}
                      Ranked Online matches (K={rankingConfig.tracks.trading.kFactorPlacement}, then K=
                      {rankingConfig.tracks.trading.kFactorStandard}).
                    </li>
                    <li>
                      <strong>Turn-{rankingConfig.tracks.trading.minTurnsForRanked} Minimum:</strong>{' '}
                      Matches ending before Turn {rankingConfig.tracks.trading.minTurnsForRanked} do not
                      award or deduct Shares.
                    </li>
                    <li>
                      <strong>Playlist Weights:</strong> Small-Cap{' '}
                      {Math.round((rankingConfig.tracks.trading.mapTierWeights.small ?? 0.85) * 100)}% ·
                      Mid-Cap{' '}
                      {Math.round(
                        (rankingConfig.tracks.trading.mapTierWeights.medium_ranked ?? 1) * 100
                      )}
                      % · Large-Cap{' '}
                      {Math.round((rankingConfig.tracks.trading.mapTierWeights.large ?? 1) * 100)}%.
                    </li>
                    <li>
                      <strong>Anti-Abuse &amp; Seasons:</strong> Repeat opponents within{' '}
                      {rankingConfig.tracks.trading.repeatOpponentWindowHours}h dampen to{' '}
                      {Math.round(rankingConfig.tracks.trading.repeatOpponentDampening * 100)}% after{' '}
                      {rankingConfig.tracks.trading.repeatOpponentFullMatches} matches; Quarterly
                      Earnings Seasons soft-reset halfway toward 1,000 Shares.
                    </li>
                  </ul>

                  {rankState.seasonHistory.length > 0 && (
                    <div className="rank-season-history">
                      <div className="rail-section-title" style={{ marginTop: 8, marginBottom: 4 }}>
                        Past Seasons
                      </div>
                      <div className="rank-season-list">
                        {rankState.seasonHistory.map((s) => (
                          <div key={s.seasonId} className="rank-season-item font-mono tnum">
                            <span>{s.seasonId}</span>
                            <span>Peak {s.peakTierName}</span>
                            <span>{formatShares(s.peakShares, rankingConfig)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-primary btn-touch"
            onClick={() => setRankingsModalOpen(false)}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
