import { useEffect, useMemo, useRef } from 'react';
import { FACTION_TO_KEY, type WinReason } from '../../core/types';
import { audioEngine } from '../../audio/AudioEngine';
import type { EventBannerAction, EventBannerData, EventBannerKind, EventBannerProps } from './types';
import './battle.css';

const WIN_REASON_LABELS: Readonly<Record<WinReason, string>> = {
  HOSTILE_TAKEOVER_GODDESS: 'HOSTILE TAKEOVER — GODDESS DEFEATED',
  HOSTILE_TAKEOVER_WIPE: 'HOSTILE TAKEOVER — ARMY WIPED',
  MARKET_MONOPOLY: 'MARKET MONOPOLY — ALL EXCHANGES HELD',
  CLOSING_BELL_FUNDING: 'MARKET CLOSE TIEBREAK — FUNDING VALUE',
  CLOSING_BELL_GODDESS_HP_PCT: 'MARKET CLOSE TIEBREAK — GODDESS HP%',
  CLOSING_BELL_DAMAGE: 'MARKET CLOSE TIEBREAK — DAMAGE DEALT',
  CLOSING_BELL_P2_DEFAULT: 'MARKET CLOSE TIEBREAK — P2 ADVANTAGE',
  FORFEIT: 'OPPONENT FORFEITED',
};

const DEFAULT_DURATION_MS: Readonly<Record<EventBannerKind, number>> = {
  OPENING_BELL: 1400,
  CLOSING_BELL: 1800,
  MONOPOLY_COUNTDOWN: 1300,
  MONOPOLY_BROKEN: 900,
  EARNINGS_CALL_PING: 1050,
  GUIDANCE_BEAT: 1350,
  GUIDANCE_MISS: 1350,
  AI_BOOM: 1200,
  AI_BUST: 1400,
  MARKET_SHIFT: 1100,
  TURN_START: 650,
  MONETIZED_FLANK: 950,
  PROPILOT_ALERT: 1200,
  PASSIVE_TRIGGER: 1250,
  VICTORY: 0,
  DEFEAT: 0,
};

function safePlaySfx(cueId: string, volume?: number): void {
  try {
    audioEngine.playSfx(cueId, volume !== undefined ? { volume } : undefined);
  } catch {
    // Graceful no-op in headless/test environments.
  }
}

function getSfxForEvent(data: EventBannerData): string | null {
  switch (data.kind) {
    case 'OPENING_BELL':
      return 'sfx_opening_bell_ring';
    case 'CLOSING_BELL':
      return 'sfx_closing_bell_ring';
    case 'MONOPOLY_COUNTDOWN':
      return data.monopolyStep === 3 ? 'sfx_monopoly_warning' : 'sfx_monopoly_tick';
    case 'MONOPOLY_BROKEN':
      return 'sfx_ui_invalid';
    case 'EARNINGS_CALL_PING':
    case 'MARKET_SHIFT':
      return 'sfx_earnings_ping';
    case 'GUIDANCE_BEAT':
    case 'AI_BOOM':
    case 'MONETIZED_FLANK':
    case 'PASSIVE_TRIGGER':
      return 'sfx_hype_gain';
    case 'GUIDANCE_MISS':
      return 'sfx_hype_drain';
    case 'AI_BUST':
      return 'sfx_vix_alert';
    case 'TURN_START':
      return data.owner === 'p2' ? 'sfx_enemy_turn_start' : 'sfx_turn_start';
    case 'PROPILOT_ALERT':
      return 'sfx_skill_debuff_freeze';
    case 'VICTORY':
    case 'DEFEAT':
      return null; // Music stings handled cleanly by ui-shell
  }
}

function BellIcon() {
  return (
    <svg className="bt-bell-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a2 2 0 0 0-2 2v.3A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2v-5a7 7 0 0 0-5-6.7V4a2 2 0 0 0-2-2Zm0 20a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Z" />
    </svg>
  );
}

function buildCopy(data: EventBannerData): {
  title: string;
  subtitle?: string;
  chips: string[];
} {
  const chips = [...(data.chips ?? [])];
  switch (data.kind) {
    case 'OPENING_BELL':
      return {
        title: data.title ?? 'OPENING BELL',
        subtitle:
          data.subtitle ??
          (data.isAfterHours
            ? 'AFTER-HOURS · FORECAST OF WAR ACTIVE'
            : data.mapName
              ? `MARKET OPEN — ${data.mapName}`
              : 'MARKET OPEN'),
        chips,
      };
    case 'CLOSING_BELL':
      if (chips.length === 0) chips.push('+1 ATK', '+4% CRIT', 'NO HEALING');
      return {
        title:
          data.title ??
          `CLOSING BELL${data.roundsLeft ? ` · ${data.roundsLeft} ROUNDS LEFT` : ''}`,
        subtitle: data.subtitle ?? 'FINAL SPRINT PROTOCOL ENGAGED',
        chips,
      };
    case 'MONOPOLY_COUNTDOWN': {
      const step = data.monopolyStep ?? 1;
      const side = data.owner === 'p2' ? '▼ P2' : '▲ P1';
      return {
        title: data.title ?? `MARKET MONOPOLY · ${step} / 3`,
        subtitle:
          data.subtitle ??
          `${side} HOLDS ${data.exchangeCount ? `ALL ${data.exchangeCount} EXCHANGES` : 'ALL EXCHANGES'}`,
        chips,
      };
    }
    case 'MONOPOLY_BROKEN':
      return {
        title: data.title ?? 'MONOPOLY BROKEN',
        subtitle: data.subtitle ?? 'COUNTDOWN RESET',
        chips,
      };
    case 'EARNINGS_CALL_PING':
      return {
        title: data.title ?? `EARNINGS CALL${data.round ? ` · R${data.round}` : ''}`,
        subtitle: data.subtitle ?? 'QUARTERLY GUIDANCE CHECK',
        chips,
      };
    case 'GUIDANCE_BEAT':
      if (chips.length === 0) chips.push('+2 ATK', '+2 DEF', '+2 MOV', '+10% HIT');
      return {
        title: data.title ?? 'GUIDANCE BEAT',
        subtitle: data.subtitle ?? 'CONSENSUS EXCEEDED · 2 TURNS',
        chips,
      };
    case 'GUIDANCE_MISS':
      if (chips.length === 0) chips.push('-1 ATK', '-1 DEF', '-1 MOV', '-5% HIT');
      return {
        title: data.title ?? 'GUIDANCE MISS',
        subtitle: data.subtitle ?? 'BELOW FORECAST · 2 TURNS',
        chips,
      };
    case 'AI_BOOM':
      if (chips.length === 0 && data.hypeDelta !== undefined) chips.push(`+${data.hypeDelta} HYPE`);
      return {
        title: data.title ?? 'AI BOOM',
        subtitle: data.subtitle ?? 'NIVI DEMAND SURGE',
        chips,
      };
    case 'AI_BUST':
      return {
        title: data.title ?? 'AI BUST',
        subtitle: data.subtitle ?? 'QUARTERLY CORRECTION TRIGGERED',
        chips,
      };
    case 'MARKET_SHIFT':
      return {
        title: data.title ?? 'MARKET SHIFT',
        subtitle: data.subtitle ?? 'LIVE TICKER VOLATILITY UPDATE',
        chips,
      };
    case 'TURN_START': {
      const side = data.owner === 'p2' ? '▼ P2 TURN' : '▲ P1 TURN';
      if (chips.length === 0 && data.hypeDelta) chips.push(`+${data.hypeDelta}H`);
      return {
        title: data.title ?? side,
        subtitle:
          data.subtitle ??
          (data.round !== undefined ? `ROUND ${String(data.round).padStart(2, '0')}` : undefined),
        chips,
      };
    }
    case 'MONETIZED_FLANK':
      if (chips.length === 0) chips.push('+4H ON KO');
      return {
        title: data.title ?? `MONETIZED FLANK → ${data.flankLabel ?? 'ROTATED'}`,
        subtitle: data.subtitle,
        chips,
      };
    case 'PROPILOT_ALERT':
      return {
        title: data.title ?? 'PROPILOT ALERT',
        subtitle: data.subtitle ?? 'PAY 1H TO MOVE OR LOCK',
        chips,
      };
    case 'PASSIVE_TRIGGER':
      return {
        title: data.title ?? 'PASSIVE ACTIVATED',
        subtitle: data.subtitle,
        chips,
      };
    case 'VICTORY':
      return {
        title: data.title ?? 'VICTORY',
        subtitle:
          data.subtitle ??
          (data.winReason ? WIN_REASON_LABELS[data.winReason] : 'SESSION CLOSED'),
        chips,
      };
    case 'DEFEAT':
      return {
        title: data.title ?? 'DEFEAT',
        subtitle:
          data.subtitle ??
          (data.winReason ? WIN_REASON_LABELS[data.winReason] : 'LIQUIDATED'),
        chips,
      };
  }
}

export function EventBanner({
  data,
  speed = 'normal',
  reducedMotion,
  onDismiss,
  onRematch,
  onViewReplay,
  onReturnToLobby,
  actions,
}: EventBannerProps) {
  const bannerKey = useMemo(() => {
    if (!data) return null;
    return (
      data.id ??
      `${data.kind}:${data.round ?? ''}:${data.turnNumber ?? ''}:${data.owner ?? ''}:${data.monopolyStep ?? ''}:${data.title ?? ''}:${data.subtitle ?? ''}:${data.flankLabel ?? ''}`
    );
  }, [data]);

  const dataRef = useRef(data);
  dataRef.current = data;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const isEndgame = data?.kind === 'VICTORY' || data?.kind === 'DEFEAT';
  const isBlocking = data?.blocking ?? isEndgame;
  const isReduced =
    reducedMotion ||
    (typeof window !== 'undefined' &&
      (document.documentElement.dataset.reducedMotion === 'true' ||
        (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)));

  useEffect(() => {
    if (!bannerKey || isEndgame || !isBlocking) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onDismissRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [bannerKey, isEndgame, isBlocking]);

  useEffect(() => {
    const current = dataRef.current;
    if (!current || !bannerKey) return;

    if (speed === 'skip' && !isEndgame) {
      onDismissRef.current?.();
      return;
    }

    const cue = getSfxForEvent(current);
    if (cue) safePlaySfx(cue);

    if (isEndgame || isBlocking) return;

    const baseDuration =
      current.durationMs ??
      (current.kind === 'MONOPOLY_COUNTDOWN' && current.monopolyStep === 3
        ? 2200
        : DEFAULT_DURATION_MS[current.kind]);
    const scale = isReduced ? 0.85 : speed === 'fast' ? 0.6 : 1;
    const ms = Math.max(250, Math.round(baseDuration * scale));

    const timer = window.setTimeout(() => {
      onDismissRef.current?.();
    }, ms);
    return () => window.clearTimeout(timer);
  }, [bannerKey, speed, isEndgame, isBlocking, isReduced]);

  if (!data || (speed === 'skip' && !isEndgame)) return null;

  const copy = buildCopy(data);
  const factionKey = data.faction ? FACTION_TO_KEY[data.faction] : undefined;
  const assertive =
    data.kind === 'CLOSING_BELL' ||
    data.kind === 'MONOPOLY_COUNTDOWN' ||
    data.kind === 'AI_BUST' ||
    isEndgame;

  // Victory / Defeat celebratory overlay
  if (isEndgame) {
    const resolvedActions: EventBannerAction[] =
      actions && actions.length > 0
        ? actions
        : [
            ...(onRematch ? [{ label: 'Rematch', onClick: onRematch, variant: 'primary' as const }] : []),
            ...(onViewReplay
              ? [{ label: 'View Replay', onClick: onViewReplay, variant: 'secondary' as const }]
              : []),
            ...(onReturnToLobby
              ? [{ label: 'Return to Lobby', onClick: onReturnToLobby, variant: 'ghost' as const }]
              : []),
          ];

    return (
      <div
        key={bannerKey ?? 'endgame'}
        className="bt-scope bt-banner-layer"
        data-faction={factionKey}
        data-blocking="true"
        data-reduced={isReduced ? 'true' : 'false'}
        role="dialog"
        aria-modal="true"
        aria-live="assertive"
        aria-label={copy.title}
      >
        <div className="bt-endgame-card" data-kind={data.kind}>
          {factionKey === 'alpha' && <div className="bt-alpha-bar" aria-hidden="true" />}
          <span className="bt-endgame-badge">
            {data.kind === 'VICTORY' ? 'SESSION WON' : 'SESSION LOST'}
          </span>
          <h2 className="bt-endgame-title">{copy.title}</h2>
          {copy.subtitle && <div className="bt-endgame-reason">{copy.subtitle}</div>}
          {data.detail && <div className="bt-event-subtitle">{data.detail}</div>}

          {data.stats && data.stats.length > 0 && (
            <div className="bt-endgame-stats">
              {data.stats.map((s) => (
                <div key={s.label} className="bt-endgame-stat">
                  <span className="bt-endgame-stat-label">{s.label}</span>
                  <span className="bt-endgame-stat-value bt-tnum">{s.value}</span>
                </div>
              ))}
            </div>
          )}

          {data.rankSummary && (
            <div
              className="bt-endgame-rank"
              data-testid="endgame-rank-summary"
              data-track={data.rankSummary.trackId}
              style={{ ['--bt-rank-color' as string]: data.rankSummary.tierColor }}
            >
              <div className="bt-endgame-rank-top">
                <span className="bt-endgame-rank-track">
                  {data.rankSummary.trackLabel} · <strong>{data.rankSummary.tag}</strong>
                </span>
                <span
                  className="bt-endgame-rank-delta bt-tnum"
                  data-sign={
                    data.rankSummary.sharesDelta > 0
                      ? 'pos'
                      : data.rankSummary.sharesDelta < 0
                        ? 'neg'
                        : 'zero'
                  }
                >
                  {data.rankSummary.sharesDeltaFormatted}
                </span>
              </div>

              <div className="bt-endgame-rank-mid">
                <span className="bt-endgame-rank-tier">
                  <span className="bt-endgame-rank-dot" aria-hidden="true" />
                  <span>
                    {data.rankSummary.tierName}
                    {data.rankSummary.inPlacement
                      ? ` (${data.rankSummary.placementsCompleted}/${data.rankSummary.placementsRequired})`
                      : ''}
                  </span>
                </span>
                <span className="bt-endgame-rank-shares bt-tnum">
                  {data.rankSummary.sharesFormatted}
                </span>
              </div>

              <div className="bt-endgame-rank-bar" aria-hidden="true">
                <div
                  className="bt-endgame-rank-bar-fill"
                  style={{ width: `${data.rankSummary.progressPct}%` }}
                />
              </div>

              {(data.rankSummary.eventBonusApplied ||
                data.rankSummary.promoted ||
                data.rankSummary.demoted ||
                data.rankSummary.reason) && (
                <div className="bt-endgame-rank-note">
                  {data.rankSummary.eventBonusApplied && (
                    <span
                      className="bt-endgame-rank-callout"
                      data-kind="promoted"
                      data-testid="endgame-2x-shares-pill"
                    >
                      {`${data.rankSummary.eventMultiplier ?? 2}× NEW YEAR'S SHARES BONUS`}
                    </span>
                  )}
                  {data.rankSummary.promoted && (
                    <span className="bt-endgame-rank-callout" data-kind="promoted">
                      ▲ PROMOTED TO {data.rankSummary.tierName.toUpperCase()}
                    </span>
                  )}
                  {data.rankSummary.demoted && (
                    <span className="bt-endgame-rank-callout" data-kind="demoted">
                      ▼ DEMOTED TO {data.rankSummary.tierName.toUpperCase()}
                    </span>
                  )}
                  {data.rankSummary.reason && (
                    <span className="bt-endgame-rank-reason">{data.rankSummary.reason}</span>
                  )}
                </div>
              )}
            </div>
          )}

          {resolvedActions.length > 0 && (
            <div className="bt-endgame-actions">
              {resolvedActions.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  className="bt-btn"
                  data-variant={act.variant ?? 'secondary'}
                  onClick={act.onClick}
                >
                  {act.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Non-blocking mid-match milestone banners / top toasts
  const isCompactTop =
    data.kind === 'TURN_START' ||
    data.kind === 'MONETIZED_FLANK' ||
    data.kind === 'EARNINGS_CALL_PING' ||
    data.kind === 'MARKET_SHIFT' ||
    data.kind === 'PASSIVE_TRIGGER';
  const monopolyLit =
    data.kind === 'MONOPOLY_COUNTDOWN' ? (data.exchangeCount ?? 5) : 0;

  return (
    <div
      key={bannerKey ?? 'banner'}
      className="bt-scope bt-banner-layer"
      data-faction={factionKey}
      data-placement={isCompactTop ? 'top' : 'center'}
      data-blocking={isBlocking ? 'true' : 'false'}
      data-reduced={isReduced ? 'true' : 'false'}
      role={isBlocking ? 'dialog' : 'status'}
      aria-modal={isBlocking ? 'true' : undefined}
      aria-live={assertive ? 'assertive' : 'polite'}
      aria-atomic="true"
      onClick={isBlocking ? () => onDismiss?.() : undefined}
    >
      {data.kind === 'OPENING_BELL' && !isReduced && (
        <div className="bt-shockwave-ring" aria-hidden="true" />
      )}
      <div
        className="bt-event-slab"
        data-kind={data.kind}
        data-owner={data.owner}
        data-compact={isCompactTop ? 'true' : 'false'}
      >
        {data.kind === 'MONETIZED_FLANK' && <div className="bt-alpha-bar" aria-hidden="true" />}

        <div className="bt-event-head">
          {(data.kind === 'OPENING_BELL' || data.kind === 'CLOSING_BELL') && <BellIcon />}
          {data.kind === 'CLOSING_BELL' && (
            <span className="bt-closing-bars" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          )}
          <h3 className="bt-event-title bt-tnum">{copy.title}</h3>
        </div>

        {copy.subtitle && <div className="bt-event-subtitle bt-tnum">{copy.subtitle}</div>}

        {(data.kind === 'MONOPOLY_COUNTDOWN' || data.kind === 'MONOPOLY_BROKEN') && (
          <div className="bt-monopoly-pips" aria-hidden="true">
            {Array.from({ length: data.exchangeCount ?? 5 }).map((_, i) => (
              <span
                key={i}
                className="bt-monopoly-pip"
                data-active={data.kind === 'MONOPOLY_COUNTDOWN' && i < monopolyLit ? 'true' : 'false'}
                data-broken={data.kind === 'MONOPOLY_BROKEN' ? 'true' : 'false'}
                data-owner={data.owner ?? 'p1'}
              >
                $
              </span>
            ))}
          </div>
        )}

        {copy.chips.length > 0 && (
          <div className="bt-event-chips">
            {copy.chips.map((chip, idx) => (
              <span key={`${chip}-${idx}`} className="bt-event-chip bt-tnum">
                {chip}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default EventBanner;
