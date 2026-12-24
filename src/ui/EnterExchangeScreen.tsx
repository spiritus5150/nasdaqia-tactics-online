/**
 * Nasdaqia Tactics Online v1.4 — "Enter Stock Exchange" Title Gate
 *
 * Full-screen branded welcome gate featuring the official Nasdaqia logo.
 * Clicking "Enter Stock Exchange" (or pressing Enter / Space) synchronously
 * unlocks Web Audio inside the user gesture and kicks off "Opening Bell Lounge"
 * (`mus_title_lobby`) in the Main Menu.
 *
 * Safe-scroll (`justify-content: flex-start`, inner card `margin: auto 0`)
 * guarantees `getBoundingClientRect().top >= 0` and `0px` horizontal overflow
 * across 1440x900, 1280x720, 390x844, and 844x390.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import { APP_VERSION_LABEL, assetUrl, getActiveLimitedTimeBoards, getAvailableMaps } from '../core';
import { useGameStore } from '../state/gameStore';
import { mountMenuSnow } from './menuSnow';
import { TickerRibbon } from './TickerRibbon';

export const EnterExchangeScreen: React.FC = () => {
  const { data, ready, mapThemes, marketFeed, onlineRoomCode, enterExchange, prefs } = useGameStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const [pendingEntry, setPendingEntry] = useState(false);
  const [trackCount, setTrackCount] = useState(() => audioEngine.getMusicTracks().length || 16);

  const heroBackdrop = assetUrl(mapThemes?.titleBackdrop ?? 'assets/maps/title_exchange_hero.webp');
  const officialLogoWebp = assetUrl('nasdaqia-official-logo-320.webp');
  const officialLogoPng = assetUrl('nasdaqia-official-logo-1024.png');

  const goddessCount = data?.goddesses?.goddesses?.length ?? 5;
  const boardCount = useMemo(() => {
    if (data?.mapIndex?.maps) {
      return getAvailableMaps(data.mapIndex.maps).length;
    }
    return 9 + getActiveLimitedTimeBoards().length;
  }, [data]);

  useEffect(() => {
    const liveCount = audioEngine.getMusicTracks().length;
    if (liveCount > 0) setTrackCount(liveCount);
  }, [ready]);

  useEffect(() => {
    if (ready && pendingEntry) {
      setPendingEntry(false);
    }
  }, [ready, pendingEntry]);

  useEffect(() => {
    const snow = mountMenuSnow(containerRef.current, {
      zIndex: 5,
      reducedMotion: prefs.reducedMotion,
    });
    return () => snow.destroy();
  }, [prefs.reducedMotion]);

  const handleEnter = (opts?: { muted?: boolean }) => {
    if (!ready) {
      setPendingEntry(true);
    }
    enterExchange(opts);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toUpperCase();
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA') {
        return;
      }
      e.preventDefault();
      handleEnter({ muted: false });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enterExchange, ready]);

  return (
    <div ref={containerRef} className="enter-exchange-screen" data-testid="enter-exchange-screen">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
        placement="top"
      />

      <img
        className="title-backdrop enter-exchange-backdrop"
        src={heroBackdrop}
        alt=""
        fetchPriority="high"
        decoding="async"
        aria-hidden="true"
      />
      <div className="enter-exchange-scrim" aria-hidden="true" />

      <div className="enter-exchange-scroll scroll-y">
        <main className="enter-exchange-card" aria-label="Nasdaqia Stock Exchange Entry">
          <div className="enter-exchange-eyebrow">
            <span>DIVISION 6 // SILENT NIGHTS</span>
            <span className="pill pill-hype">LIVE MARKET META</span>
          </div>

          <div className="enter-exchange-logo-wrap">
            <div className="enter-exchange-logo-halo" aria-hidden="true" />
            <picture>
              <source srcSet={officialLogoWebp} type="image/webp" />
              <img
                className="enter-exchange-logo"
                src={officialLogoPng}
                alt="Nasdaqia Official Logo"
                width={160}
                height={160}
                decoding="async"
              />
            </picture>
          </div>

          <div className="enter-exchange-titles">
            <h1 className="enter-exchange-wordmark">NASDAQIA</h1>
            <div className="enter-exchange-subtag">TACTICS ONLINE // {APP_VERSION_LABEL}</div>
          </div>

          {onlineRoomCode && (
            <div className="enter-exchange-room-pill">
              <span className="pill pill-p1 font-mono">JOINING ROOM {onlineRoomCode}</span>
            </div>
          )}

          <div className="enter-exchange-actions">
            <button
              type="button"
              className="btn btn-cta enter-exchange-cta"
              data-testid="enter-exchange-btn"
              onClick={() => handleEnter({ muted: false })}
            >
              <span className="enter-exchange-cta-label">
                {pendingEntry && !ready ? 'OPENING FLOOR…' : 'ENTER STOCK EXCHANGE'}
              </span>
              <span className="enter-exchange-cta-arrow" aria-hidden="true">→</span>
            </button>

            <div className="enter-exchange-audio-row">
              <span className="enter-exchange-audio-hint">
                Audio &amp; Live Soundtrack Enabled on Entry
              </span>
              <button
                type="button"
                className="enter-exchange-muted-btn"
                data-testid="enter-exchange-muted-btn"
                onClick={() => handleEnter({ muted: true })}
              >
                Enter Muted
              </button>
            </div>
          </div>

          <footer className="enter-exchange-footer">
            <span>
              Market Status:{' '}
              <strong
                className={`${marketFeed?.isFallback || marketFeed?.isStale ? 'text-warn' : 'text-bull'} tnum`}
                data-testid="enter-market-status-label"
              >
                {marketFeed?.statusLabel ?? 'Ready'}
              </strong>
            </span>
            <span>{goddessCount} Goddesses · {boardCount} Maps · {trackCount} Original Tracks</span>
          </footer>
        </main>
      </div>
    </div>
  );
};
