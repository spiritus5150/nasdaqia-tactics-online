/**
 * Nasdaqia Tactics Online v1 — Live Stock Ticker Ribbon
 * Displays AAPL / MSFT / GOOGL / META / NVDA + ^VIX regime + Open Market / Forecast of War badge
 * + Stale/Neutral fallback indicator. Click any ticker for 5-day trend & match-lock popover.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getBuffTierModifier } from '../core';
import { formatMarketDate, formatMarketUpdateTime } from '../core/marketFeed';
import type { FactionKey, MarketState, TickerSymbol } from '../core';
import { getBuffTierDisplay, getVixDisplay, formatSignedPct } from './uiIcons';

const FACTION_KEYS: readonly FactionKey[] = ['appla', 'micro', 'alpha', 'metty', 'nivi'];

const FACTION_KEY_TO_GODDESS: Record<FactionKey, string> = {
  appla: 'Appla',
  micro: 'Micro',
  alpha: 'Alpha',
  metty: 'Metty',
  nivi: 'Nivi',
};

export interface TickerRibbonProps {
  marketState: MarketState | null;
  isStale?: boolean;
  isFallback?: boolean;
  fogOfWarActive?: boolean;
  placement?: 'top' | 'bottom';
  locked?: boolean;
}

export const TickerRibbon: React.FC<TickerRibbonProps> = ({
  marketState,
  isStale = false,
  isFallback = false,
  fogOfWarActive,
  placement = 'top',
  locked = false,
}) => {
  const ribbonRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [popover, setPopover] = useState<{
    sym: TickerSymbol | '^VIX';
    x: number;
    y: number;
    lines: string[];
  } | null>(null);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && ribbonRef.current?.contains(target)) return;
      if (target && popoverRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopover(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popover]);

  const items = useMemo(() => {
    if (!marketState) return [];
    return FACTION_KEYS.map((key) => ({
      key,
      goddessName: FACTION_KEY_TO_GODDESS[key],
      snap: marketState.tickers[key],
      display: getBuffTierDisplay(marketState.tickers[key].buff_tier),
      mod: getBuffTierModifier(marketState.tickers[key].buff_tier),
    }));
  }, [marketState]);

  if (!marketState) return null;

  const isFog = fogOfWarActive ?? marketState.fog_of_war_active;
  const isNeutralNotice = isStale || isFallback || marketState.source === 'neutral_mode';
  const vixInfo = getVixDisplay(marketState.vix.regime);

  const sessionText = isNeutralNotice
    ? 'MARKET NEUTRAL (OFFLINE / STALE FEED)'
    : marketState.is_market_holiday
      ? 'HOLIDAY CARRYOVER'
      : isFog
        ? 'FORECAST OF WAR'
        : 'OPEN MARKET';

  const dotClass = isNeutralNotice
    ? 'ticker-dot ticker-dot--stale'
    : isFog
      ? 'ticker-dot ticker-dot--fow'
      : 'ticker-dot';

  const openTickerInfo = (
    e: React.MouseEvent<HTMLButtonElement>,
    sym: TickerSymbol | '^VIX',
    lines: string[]
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const maxW = Math.min(320, window.innerWidth - 16);
    const x = Math.min(Math.max(8, window.innerWidth - maxW - 8), Math.max(8, rect.left));
    const rawY = placement === 'bottom' ? rect.top - 148 : rect.bottom + 6;
    const y = Math.min(Math.max(8, window.innerHeight - 164), Math.max(8, rawY));
    setPopover((prev) => (prev && prev.sym === sym ? null : { sym, x, y, lines }));
  };

  const updateTime = formatMarketUpdateTime(marketState.updated_at_iso);
  const displayDate = formatMarketDate(marketState.market_date);
  const dateWithTime = updateTime ? `${displayDate} · ${updateTime}` : displayDate;

  const renderTrackItems = (dupKey: string) => (
    <div className="ticker-group" aria-hidden={dupKey === 'b' ? true : undefined}>
      {items.map(({ key, goddessName, snap, display, mod }) => {
        const atkStr = mod.atk > 0 ? `+${mod.atk}` : `${mod.atk}`;
        const defStr = mod.def > 0 ? `+${mod.def}` : `${mod.def}`;
        const hypeSuffix = mod.startingHype > 0 ? ` · +${mod.startingHype} Starting Hype` : '';
        const statLine = `Goddess ${goddessName}: ${atkStr} ATK / ${defStr} DEF${hypeSuffix}`;
        return (
          <button
            key={`${dupKey}-${key}`}
            type="button"
            className="ticker-item tnum"
            tabIndex={dupKey === 'b' ? -1 : undefined}
            title={`${goddessName} (${snap.symbol}): ${formatSignedPct(snap.daily_change_pct)} · ${statLine}`}
            onClick={(e) =>
              openTickerInfo(e, snap.symbol, [
                statLine,
                `Close: $${snap.close.toFixed(2)} (Prev $${snap.prev_close.toFixed(2)})`,
                `Daily Δ: ${formatSignedPct(snap.daily_change_pct)} · 5D Trend: ${formatSignedPct(snap.trend_5d_pct)}`,
                `Buff Tier: ${display.label} (${display.short})`,
                locked ? `Snapshot locked: ${dateWithTime}` : `Feed updated: ${dateWithTime}`,
              ])
            }
          >
            <span className="ticker-item-sym">{snap.symbol}</span>
            <span className="text-secondary">${snap.close.toFixed(2)}</span>
            <span className={display.cls === 'pill-bull' ? 'text-bull' : display.cls === 'pill-bear' ? 'text-bear' : 'text-muted'}>
              {display.arrow} {formatSignedPct(snap.daily_change_pct)}
            </span>
            <span className={`pill ${display.cls}`}>{display.short}</span>
          </button>
        );
      })}
      <button
        key={`${dupKey}-vix`}
        type="button"
        className="ticker-item tnum"
        tabIndex={dupKey === 'b' ? -1 : undefined}
        onClick={(e) =>
          openTickerInfo(e, '^VIX', [
            `^VIX Close: ${marketState.vix.close.toFixed(2)} (${formatSignedPct(marketState.vix.change_pct)})`,
            `Regime: ${vixInfo.label}`,
            `Calm <15 · Normal 15–20 · Elevated 20.01–30 · Panic >30`,
            `Source: ${marketState.source}`,
          ])
        }
      >
        <span className="ticker-item-sym">^VIX</span>
        <span>{marketState.vix.close.toFixed(2)}</span>
        <span className={`pill ${vixInfo.cls}`}>{vixInfo.label}</span>
      </button>
    </div>
  );

  return (
    <section
      ref={ribbonRef}
      className={`ticker-ribbon ${placement === 'bottom' ? 'ticker-ribbon--bottom' : ''}`}
      aria-label="Live Stock Ticker"
    >
      <div className="ticker-session-badge">
        <span className={dotClass} aria-hidden="true" />
        <span className={isNeutralNotice ? 'text-warn' : isFog ? 'text-secondary' : 'text-bull'}>
          {sessionText}
        </span>
      </div>
      <div className="ticker-marquee-window">
        <div className="ticker-fade-left" aria-hidden="true" />
        <div className="ticker-fade-right" aria-hidden="true" />
        <div className={`ticker-track ticker-track--${marketState.vix.regime}`}>
          {renderTrackItems('a')}
          {renderTrackItems('b')}
        </div>
      </div>

      {popover &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="ticker-popover tnum"
            style={{ left: popover.x, top: popover.y }}
            role="dialog"
            aria-label={`${popover.sym} quote details`}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong className="font-mono">{popover.sym}</strong>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setPopover(null)}
                aria-label="Close quote details"
              >
                ×
              </button>
            </div>
            {popover.lines.map((line, i) => (
              <div key={i} className="text-secondary" style={{ fontSize: 'var(--type-micro)', marginBottom: 3 }}>
                {line}
              </div>
            ))}
          </div>,
          document.body
        )}
    </section>
  );
};
