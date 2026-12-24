/**
 * Nasdaqia Tactics Online v1 — Title Screen
 * Safe-scroll (`justify-content: flex-start`, inner hero `margin: auto 0`) guaranteeing
 * `getBoundingClientRect().top >= 0` across 1280x720, 1440x900, 390x844, and 844x390.
 */

import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { APP_VERSION_LABEL, assetUrl, getActiveLimitedTimeBoards, getAvailableMaps } from '../core';
import { useGameStore } from '../state/gameStore';
import { LimitedTimeBoardBanner } from './LimitedTimeBoardBanner';
import { mountMenuSnow } from './menuSnow';
import { TickerRibbon } from './TickerRibbon';
import { IconGear } from './uiIcons';

export const TitleScreen: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    data,
    mapThemes,
    marketFeed,
    startQuickSkirmish,
    startMatch,
    startDailyChallenge,
    startTutorialMatch,
    setSetupConfig,
    setSetupModalOpen,
    setOnlineModalOpen,
    setRankingsModalOpen,
    setAccountModalOpen,
    openRankedPlaylist,
    rankState,
    paperRankBadge,
    tradingRankBadge,
    authUser,
    traderHandle,
    setScreen,
    openDrawer,
    audioMuted,
    prefs,
  } = useGameStore();

  const heroBackdrop = assetUrl(mapThemes?.titleBackdrop ?? 'assets/maps/title_exchange_hero.webp');
  const activeRankBadge = rankState.trading.gamesPlayed > 0 ? tradingRankBadge : paperRankBadge;
  const availableMapCount = data
    ? getAvailableMaps(data.mapIndex.maps).length
    : 9 + getActiveLimitedTimeBoards().length;
  const goddessCount = data?.goddesses.goddesses.length ?? 5;
  const entityCount = data
    ? data.goddesses.goddesses.length +
      data.signatures.signatures.length +
      data.signatures.spawn_tokens.length +
      data.executives.executives.length +
      data.units.units.length
    : 141;
  const [trackCount, setTrackCount] = useState<number>(() => audioEngine.getMusicTracks().length || 16);
  const [sfxCount, setSfxCount] = useState<number>(() => audioEngine.getSfxCues().length || 44);
  const [nowPlayingTitle, setNowPlayingTitle] = useState<string | null>(
    () => audioEngine.getCurrentTrack()?.title ?? null
  );

  useEffect(() => {
    const snow = mountMenuSnow(containerRef.current, {
      zIndex: 5,
      reducedMotion: prefs.reducedMotion,
    });
    return () => snow.destroy();
  }, [prefs.reducedMotion]);

  useEffect(() => {
    const refreshAudioCounts = () => {
      const m = audioEngine.getMusicTracks().length;
      const s = audioEngine.getSfxCues().length;
      if (m > 0) setTrackCount(m);
      if (s > 0) setSfxCount(s);
    };
    refreshAudioCounts();
    return audioEngine.subscribe((snap) => {
      refreshAudioCounts();
      const tr = audioEngine.getCurrentTrack();
      setNowPlayingTitle(
        tr?.title ??
          (snap.currentTrackId === 'mus_title_lobby'
            ? 'Opening Bell Lounge'
            : snap.currentTrackId === 'mus_battle_forecast_war'
              ? 'After-Hours Fog'
              : null)
      );
    });
  }, []);

  return (
    <div ref={containerRef} className="title-screen">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
        placement="top"
      />

      <div
        className="title-backdrop"
        style={{ backgroundImage: `url("${heroBackdrop}")` }}
        aria-hidden="true"
      />
      <div className="title-backdrop-scrim" aria-hidden="true" />

      <div className="title-scroll-area scroll-y">
        <div className="title-hero-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <header className="title-brand-header">
              <div className="title-eyebrow">
                <span>DIVISION 6 // SILENT NIGHTS</span>
                <span className="pill pill-hype">LIVE MARKET META</span>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'clamp(10px, 1.5vw, 14px)',
                  maxWidth: '100%',
                  minWidth: 0,
                }}
              >
                <img
                  src={assetUrl('icon-192.png')}
                  alt="Nasdaqia Logo"
                  width={56}
                  height={56}
                  style={{
                    width: 'clamp(42px, 5.2vw, 56px)',
                    height: 'clamp(42px, 5.2vw, 56px)',
                    flexShrink: 0,
                    display: 'block',
                    borderRadius: 12,
                    border: '1px solid rgba(255, 255, 255, 0.16)',
                    boxShadow: '0 8px 22px rgba(11, 45, 82, 0.65)',
                    objectFit: 'cover',
                    backgroundColor: '#0B2D52',
                  }}
                />
                <h1 className="title-wordmark">NASDAQIA</h1>
              </div>
              <div className="title-subtag">TACTICS ONLINE // {APP_VERSION_LABEL}</div>
            </header>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
              <button
                type="button"
                className="btn btn-sm btn-touch title-rank-pill"
                data-testid="title-rank-pill"
                onClick={() => setRankingsModalOpen(true)}
                aria-label={`View Ranking Tiers: ${activeRankBadge.tierName}, ${activeRankBadge.sharesFormatted}`}
                title="View Wall Street Ranking Tiers & Shares Ladder"
                style={{ ['--rank-pill-color' as string]: activeRankBadge.tierColor }}
              >
                <span className="title-rank-dot" aria-hidden="true" />
                <span className="title-rank-tier">{activeRankBadge.tierName}</span>
                <span className="title-rank-shares font-mono tnum">
                  {activeRankBadge.shares.toLocaleString('en-US')}
                </span>
                <span className="title-rank-tag font-mono">{activeRankBadge.tag}</span>
              </button>
              <button
                type="button"
                className={`btn btn-sm btn-touch title-account-btn ${authUser ? 'is-signed-in' : ''}`}
                data-testid="title-account-btn"
                onClick={() => setAccountModalOpen(true)}
                aria-label={authUser ? `Account @${traderHandle}` : 'Sign in with Google'}
                title={authUser ? `Signed in as @${traderHandle} — Cloud Synced` : 'Sign in with Google for Cloud Sync & Leaderboards'}
              >
                {authUser ? (
                  <>
                    <span className="title-account-dot" aria-hidden="true" />
                    <span className="title-account-handle font-mono">@{traderHandle}</span>
                  </>
                ) : (
                  <span>Sign In</span>
                )}
              </button>
            </div>
          </div>

          <LimitedTimeBoardBanner />

          {/* Primary Play Modes (2x2 Desktop / 1-col Mobile) */}
          <div className="title-mode-grid">
            <div className="mode-card mode-card--primary mode-card--split">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span className="pill pill-indigo">VS AI</span>
                  <span className="pill pill-flat">ALL {availableMapCount} MAPS</span>
                </div>
                <div className="mode-card-title">Quick Skirmish</div>
                <div className="mode-card-desc">
                  Casual practice vs. AI or climb your Paper Trading Rank in Ranked Skirmish with scaled random opponents.
                </div>
              </div>
              <div className="mode-card-actions">
                <button
                  type="button"
                  className="btn btn-cta btn-touch"
                  onClick={() => void startQuickSkirmish()}
                >
                  PLAY SKIRMISH
                </button>
                <button
                  type="button"
                  className="btn btn-cta btn-ranked-paper btn-touch"
                  data-testid="btn-ranked-skirmish"
                  onClick={() => openRankedPlaylist('paper')}
                >
                  RANKED SKIRMISH
                </button>
              </div>
            </div>

            <div className="mode-card mode-card--featured mode-card--split">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span className="pill pill-hype">ONLINE PVP</span>
                  <span className="pill pill-flat">4-LETTER CODE</span>
                </div>
                <div className="mode-card-title">Online</div>
                <div className="mode-card-desc">
                  Host a private PeerJS room (<code>?room=WXYZ</code>) or queue live skill-based Ranked Online matchmaking.
                </div>
              </div>
              <div className="mode-card-actions">
                <button
                  type="button"
                  className="btn btn-hype btn-touch"
                  onClick={() => setOnlineModalOpen(true)}
                >
                  OPEN LOBBY
                </button>
                <button
                  type="button"
                  className="btn btn-hype btn-ranked-online btn-touch"
                  data-testid="btn-ranked-online"
                  onClick={() => openRankedPlaylist('trading')}
                >
                  RANKED ONLINE
                </button>
              </div>
            </div>

            <button
              type="button"
              className="mode-card"
              onClick={() => {
                setSetupConfig({ mode: 'draft', tier: 'medium_ranked', mapId: 'medium_ipo_trading_floor' });
                setSetupModalOpen(true);
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span className="pill pill-bull">RANKED / CUSTOM</span>
                  <span className="pill pill-flat">$48 STANDARD</span>
                </div>
                <div className="mode-card-title">Custom Draft &amp; Rules</div>
                <div className="mode-card-desc">
                  Configure Open Market / Forecast of War, VIX Volatility Rifts, Classic Core-7 vs v1.1+, or Neutral Mode.
                </div>
              </div>
              <span className="btn btn-cta" style={{ alignSelf: 'flex-start', minHeight: 34, padding: '0 16px', fontSize: '0.78rem' }}>
                CONFIGURE DRAFT →
              </span>
            </button>

            <div className="title-mode-subgrid">
              <button
                type="button"
                className="mode-card"
                onClick={() => void startDailyChallenge()}
                style={{ padding: 13 }}
              >
                <div>
                  <span className="pill pill-warn" style={{ marginBottom: 4, display: 'inline-flex' }}>
                    DAILY
                  </span>
                  <div className="mode-card-title" style={{ fontSize: '0.98rem' }}>
                    Daily Challenge
                  </div>
                  <div className="mode-card-desc" style={{ fontSize: 'var(--type-ui)' }}>
                    Fixed daily seed synced to today&apos;s market close.
                  </div>
                </div>
              </button>

              <button
                type="button"
                className="mode-card"
                onClick={() => void startMatch({ mode: 'hotseat', tier: 'medium_ranked', mapId: 'medium_ipo_trading_floor' })}
                style={{ padding: 13 }}
              >
                <div>
                  <span className="pill pill-p1" style={{ marginBottom: 4, display: 'inline-flex' }}>
                    2P LOCAL
                  </span>
                  <div className="mode-card-title" style={{ fontSize: '0.98rem' }}>
                    Local Hotseat
                  </div>
                  <div className="mode-card-desc" style={{ fontSize: 'var(--type-ui)' }}>
                    Pass-the-device with Forecast of War privacy curtain.
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Meta Utility Row */}
          <div className="title-util-row">
            <button
              type="button"
              className="title-util-btn"
              onClick={() => void startTutorialMatch()}
            >
              Tutorial
            </button>
            <button
              type="button"
              className="title-util-btn"
              onClick={() => setScreen('builder')}
            >
              Army Builder
            </button>
            <button
              type="button"
              className="title-util-btn"
              onClick={() => setScreen('codex')}
            >
              Codex ({entityCount})
            </button>
            <button
              type="button"
              className="title-util-btn"
              onClick={() => setScreen('jukebox')}
            >
              Jukebox
            </button>
            <button
              type="button"
              className="title-util-btn"
              onClick={() => setScreen('replay')}
            >
              Replays
            </button>
            <button
              type="button"
              className="title-util-btn"
              data-testid="title-settings-btn"
              onClick={() => openDrawer('settings')}
              aria-label="Settings"
            >
              <IconGear size={14} />
              <span>Settings</span>
            </button>
          </div>

          {/* Compact Canon Footer */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 'var(--type-micro)',
              color: 'var(--text-muted)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            <span>
              Market Status:{' '}
              <strong
                className={`${marketFeed?.isFallback || marketFeed?.isStale ? 'text-warn' : 'text-bull'} tnum`}
                data-testid="market-status-label"
              >
                {marketFeed?.statusLabel ?? 'Loading...'}
              </strong>
            </span>
            {nowPlayingTitle && (
              <span
                className="pill pill-flat"
                data-testid="title-now-playing"
                style={{ fontSize: 'var(--type-micro)', color: audioMuted ? 'var(--text-muted)' : 'var(--hype-primary)' }}
              >
                {audioMuted ? 'MUTED' : 'LIVE'} · {nowPlayingTitle}
              </span>
            )}
            <span>
              {goddessCount} Goddesses · {entityCount} Entities · {availableMapCount} Maps · {trackCount} Tracks · {sfxCount} SFX
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
