/**
 * Nasdaqia Tactics Online v1 — Shared UI Icons, Standee Swatches & Formatting Helpers
 */

import React from 'react';
import { assetUrl } from '../core';
import type {
  Faction,
  FactionKey,
  MarketBuffTier,
  SpriteIndex,
  TickerSymbol,
  UnitClass,
  VixRegime,
} from '../core';

export const LOCKED_CLASS_HEX: Readonly<Record<UnitClass, string>> = {
  Soldier: '#22c55e',
  'Long Distance': '#facc15',
  Tank: '#3b82f6',
  'Fast Mover': '#14b8a6',
  'Damage Dealer': '#ef4444',
  'Death Fodder': '#94a3b8',
  'Death Fodder Token': '#94a3b8',
  'Special Forces': '#a855f7',
  Siege: '#f97316',
  Goddess: '#f59e0b',
  Signature: '#1e293b',
  Executive: '#cbd5e1',
};

export const CLASS_INITIALS: Readonly<Record<UnitClass, string>> = {
  Soldier: 'S',
  'Long Distance': 'LD',
  Tank: 'T',
  'Fast Mover': 'FM',
  'Damage Dealer': 'DD',
  'Death Fodder': 'DF',
  'Death Fodder Token': 'TK',
  'Special Forces': 'SF',
  Siege: 'SG',
  Goddess: 'G',
  Signature: 'SIG',
  Executive: 'EX',
};

export const FACTION_META: Readonly<
  Record<Faction, { key: FactionKey; ticker: TickerSymbol; hyperForm: string; ultimate: string }>
> = {
  Appla: { key: 'appla', ticker: 'AAPL', hyperForm: 'White Core', ultimate: 'One More Thing' },
  Micro: { key: 'micro', ticker: 'MSFT', hyperForm: 'Azure Window', ultimate: 'Hostile Takeover' },
  Alpha: { key: 'alpha', ticker: 'GOOGL', hyperForm: 'Chrome Iris', ultimate: 'Page Two Banishment' },
  Metty: { key: 'metty', ticker: 'META', hyperForm: 'Horizon Heart', ultimate: 'Metaverse Meltdown' },
  Nivi: { key: 'nivi', ticker: 'NVDA', hyperForm: 'Emerald Blackwell', ultimate: 'Blackwell Overdrive' },
};

/**
 * Normalizes display labels to eliminate legacy duplicates like "Signature Signature"
 * or "Executive Executive".
 */
export function normalizeUnitClassLabel(tierOrRole: string, unitClass: string): string {
  const t = tierOrRole.trim();
  const c = unitClass.trim();
  if (!t || t.toLowerCase() === c.toLowerCase()) return c;
  if (c.toLowerCase().includes(t.toLowerCase())) return c;
  if (t.toLowerCase() === 'token' && c.toLowerCase().includes('token')) return c;
  return `${t} ${c}`;
}

export function resolveSpritePath(
  spriteIndex: SpriteIndex | null,
  defId: string,
  variant:
    | 'idle'
    | 'attack'
    | 'reaction'
    | 'hyperscaleIdle'
    | 'hyperscaleAttack'
    | 'hyperscaleReaction'
    | 'hyperscaleCutin' = 'idle'
): string | null {
  if (!spriteIndex) return null;
  const entry = spriteIndex.sprites[defId];
  if (!entry) return null;
  const rel =
    variant === 'hyperscaleReaction'
      ? (entry.hyperscaleReaction ?? entry.hyperscaleIdle ?? entry.idle ?? null)
      : (entry[variant] ?? entry.idle ?? null);
  return rel ? assetUrl(rel) : null;
}

export function getBuffTierDisplay(tier: MarketBuffTier): {
  label: string;
  short: string;
  arrow: string;
  cls: 'pill-bull' | 'pill-bear' | 'pill-flat';
} {
  switch (tier) {
    case 'bull_surge':
      return { label: 'BULL SURGE', short: '+2/+2 +1H', arrow: '↗', cls: 'pill-bull' };
    case 'green_day':
      return { label: 'GREEN DAY', short: '+1/+1', arrow: '↗', cls: 'pill-bull' };
    case 'red_day':
      return { label: 'RED DAY', short: '-1/-1', arrow: '↘', cls: 'pill-bear' };
    case 'bear_crash':
      return { label: 'BEAR CRASH', short: '-2/-2', arrow: '↘', cls: 'pill-bear' };
    default:
      return { label: 'NEUTRAL', short: '0/0', arrow: '—', cls: 'pill-flat' };
  }
}

export function getVixDisplay(regime: VixRegime): {
  label: string;
  cls: 'pill-bull' | 'pill-flat' | 'pill-warn' | 'pill-danger';
} {
  switch (regime) {
    case 'calm':
      return { label: 'CALM', cls: 'pill-bull' };
    case 'elevated':
      return { label: 'ELEVATED', cls: 'pill-warn' };
    case 'panic':
      return { label: 'PANIC', cls: 'pill-danger' };
    default:
      return { label: 'NORMAL', cls: 'pill-flat' };
  }
}

export function getClassGlyphPath(unitClass: UnitClass): React.ReactNode {
  switch (unitClass) {
    case 'Soldier':
      return <path d="M5 19L19 5M14 5h5v5M7 13l4 4" />;
    case 'Long Distance':
      return (
        <>
          <circle cx="12" cy="12" r="6" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        </>
      );
    case 'Tank':
      return <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />;
    case 'Fast Mover':
      return <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />;
    case 'Damage Dealer':
      return <path d="M12 2c3 4 6 6.5 6 11a6 6 0 11-12 0c0-3 1.5-5.5 3-7 0 2 1 3 2 3 0-2.5 1-5 1-7z" />;
    case 'Death Fodder':
    case 'Death Fodder Token':
      return (
        <>
          <circle cx="12" cy="10" r="6" />
          <path d="M9 16v3h6v-3M10 10h.01M14 10h.01" />
        </>
      );
    case 'Special Forces':
      return <path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6L12 2z" />;
    case 'Siege':
      return <path d="M5 19l5-5M11 7l6 6M9 11l4 4M15 4l5 5-6 6-5-5 6-6z" />;
    case 'Goddess':
      return <path d="M3 18h18l-2-10-4.5 4L12 6l-2.5 6L5 8l-2 10z" />;
    case 'Signature':
      return <rect x="5" y="4" width="14" height="16" rx="2" />;
    case 'Executive':
      return (
        <>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2" />
        </>
      );
  }
}

export const UnitSwatch: React.FC<{
  unitClass: UnitClass;
  size?: 'sm' | 'md' | 'lg';
  showGlyph?: boolean;
  colorblind?: boolean;
  title?: string;
}> = ({ unitClass, size = 'md', showGlyph = false, colorblind = false, title }) => {
  const hex = LOCKED_CLASS_HEX[unitClass] ?? '#94a3b8';
  const isSig = unitClass === 'Signature';
  const isDarkFill = unitClass === 'Signature' || unitClass === 'Tank' || unitClass === 'Special Forces';
  const iconColor = isDarkFill ? '#f8fafc' : '#05080f';
  const sizeCls = size === 'sm' ? 'unit-swatch-sm' : size === 'lg' ? 'unit-swatch-lg' : '';

  return (
    <span
      className={`unit-swatch ${sizeCls} ${isSig ? 'unit-swatch--signature' : ''}`}
      style={{ backgroundColor: hex }}
      title={title ?? unitClass}
      aria-hidden="true"
    >
      {colorblind && size !== 'sm' ? (
        <span
          style={{
            fontSize: size === 'lg' ? '9px' : '8px',
            fontWeight: 800,
            fontFamily: 'var(--font-mono)',
            color: iconColor,
            lineHeight: 1,
          }}
        >
          {CLASS_INITIALS[unitClass]}
        </span>
      ) : showGlyph && size !== 'sm' ? (
        <svg
          width={size === 'lg' ? 14 : 12}
          height={size === 'lg' ? 14 : 12}
          viewBox="0 0 24 24"
          fill="none"
          stroke={iconColor}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {getClassGlyphPath(unitClass)}
        </svg>
      ) : null}
    </span>
  );
};

export const TeamBadge: React.FC<{ owner: 'p1' | 'p2'; compact?: boolean }> = ({
  owner,
  compact = false,
}) => {
  const isP1 = owner === 'p1';
  return (
    <span
      className={`pill ${isP1 ? 'pill-p1' : 'pill-p2'}`}
      aria-label={isP1 ? 'Player 1' : 'Player 2'}
    >
      <span>{isP1 ? '▲' : '▼'}</span>
      {!compact && <span>{isP1 ? 'P1' : 'P2'}</span>}
    </span>
  );
};

export function formatCost(cost: number): string {
  return cost % 1 === 0 ? `$${cost}` : `$${cost.toFixed(1)}`;
}

export function formatSignedPct(pct: number): string {
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export interface IconProps {
  size?: number;
  className?: string;
}

const baseSvgProps = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
});

export const IconBolt: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
  </svg>
);

export const IconLog: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

export const IconPalette: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="9" cy="10" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="14" cy="8.5" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="13" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="15.5" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);

export const IconCamera: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <path d="M23 7l-7 5 7 5V7z" />
    <rect x="1" y="5" width="15" height="14" rx="2" />
  </svg>
);

export const IconGear: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.68.26 1.2.88 1.51 1.51H21a2 2 0 110 4h-.09c-.63.31-1.25.83-1.51 1.51z" />
  </svg>
);

export const IconSoundOn: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
    <path d="M15.5 8.5a5 5 0 010 7M19 5a9.5 9.5 0 010 14" />
  </svg>
);

export const IconSoundOff: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none" />
    <path d="M22 9l-6 6M16 9l6 6" />
  </svg>
);

export const IconSidebar: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M15 4v16" />
  </svg>
);

export const IconSnowflake: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseSvgProps(size)} className={className}>
    <path d="M12 2v20M4.93 4.93l14.14 14.14M2 12h20M4.93 19.07L19.07 4.93" />
    <path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5M4.5 9.5L7 12l-2.5 2.5M19.5 9.5L17 12l2.5 2.5" />
  </svg>
);


