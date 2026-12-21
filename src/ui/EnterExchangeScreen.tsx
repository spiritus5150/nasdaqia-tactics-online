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

import React, { useEffect, useRef } from 'react';
import { APP_VERSION_LABEL, assetUrl } from '../core';
import { useGameStore } from '../state/gameStore';
import { mountMenuSnow } from './menuSnow';
import { TickerRibbon } from './TickerRibbon';

export const EnterExchangeScreen: React.FC = () => {
  const { mapThemes, marketFeed, onlineRoomCode, enterExchange, prefs } = useGameStore();
  const containerRef = useRef<HTMLDivElement>(null);

  const heroBackdrop = assetUrl(mapThemes?.titleBackdrop ?? 'assets/maps/title_exchange_hero.webp');
  const officialLogo = assetUrl('nasdaqia-official-logo-1024.png');

  useEffect(() => {
    const snow = mountMenuSnow(containerRef.current, {
      zIndex: 5,
      reducedMotion: prefs.reducedMotion,
    });
    return () => snow.destroy();
  }, [prefs.reducedMotion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toUpperCase();
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA') {
        return;
      }
      e.preventDefault();
      enterExchange();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enterExchange]);

  return (
    <div ref={containerRef} className="enter-exchange-screen" data-testid="enter-exchange-screen">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
        placement="top"
      />

      <div
        className="title-backdrop enter-exchange-backdrop"
        style={{ backgroundImage: `url("${heroBackdrop}")` }}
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
            <img
              className="enter-exchange-logo"
              src={officialLogo}
              alt="Nasdaqia Official Logo"
              width={160}
              height={160}
              decoding="async"
            />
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
              onClick={() => enterExchange()}
            >
              <span className="enter-exchange-cta-label">ENTER STOCK EXCHANGE</span>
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
                onClick={() => enterExchange({ muted: true })}
              >
                Enter Muted
              </button>
            </div>
          </div>

          <footer className="enter-exchange-footer">
            <span>
              Market Status:{' '}
              <strong className={marketFeed?.isFallback || marketFeed?.isStale ? 'text-warn' : 'text-bull'}>
                {marketFeed?.statusLabel ?? 'Ready'}
              </strong>
            </span>
            <span>5 Goddesses · 9 Boards · 14 Original Tracks</span>
          </footer>
        </main>
      </div>
    </div>
  );
};
