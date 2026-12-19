/**
 * Nasdaqia Tactics Online v1 — Zero-Click Combat Forecast Card (Into the Breach Precision)
 * Shows DMG, Hit%, Crit%, Lethal badge, post-hit HP delta bar w/ squad model KO ticks,
 * AP / Shield / Cover / Charge / Bravery / Closing Bell chips, NO COUNTER badge,
 * and Undo Lock / Exchange Flip warnings.
 */

import React from 'react';
import type { CombatForecast, UnitInstance } from '../core';
import { UnitSwatch } from './uiIcons';

export interface CombatForecastCardProps {
  forecast: CombatForecast;
  attacker: UnitInstance;
  defender: UnitInstance;
  anchorPos?: { x: number; y: number } | null;
}

export const CombatForecastCard: React.FC<CombatForecastCardProps> = ({
  forecast,
  attacker,
  defender,
  anchorPos,
}) => {
  const afterHp = Math.max(0, defender.hp - forecast.expectedDamage);
  const currentPct = Math.max(0, Math.min(100, (defender.hp / Math.max(1, defender.maxHp)) * 100));
  const afterPct = Math.max(0, Math.min(100, (afterHp / Math.max(1, defender.maxHp)) * 100));
  const deltaPct = Math.max(0, currentPct - afterPct);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;

  let left = vw - 340;
  let top = 64;
  if (anchorPos) {
    left = anchorPos.x + 28;
    if (left + 328 > vw) left = anchorPos.x - 344;
    if (left < 12) left = 12;
    top = anchorPos.y - 40;
    if (top + 210 > vh) top = vh - 220;
    if (top < 54) top = 54;
  }

  const coverBypassed =
    !forecast.isRanged && !forecast.isSiege
      ? true
      : forecast.modifiers.some((m) => m.toLowerCase().includes('ignore') || m.toLowerCase().includes('marksman'));

  return (
    <aside
      className="forecast-card forecast-math tnum"
      style={{ left, top }}
      aria-live="polite"
      aria-label="Combat forecast preview"
    >
      {/* Matchup Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <UnitSwatch unitClass={attacker.unitClass} size="sm" />
          <strong className="font-display" style={{ fontSize: '0.86rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {attacker.name}
          </strong>
          <span className={attacker.owner === 'p1' ? 'text-p1' : 'text-p2'}>
            {attacker.owner === 'p1' ? '▲' : '▼'}
          </span>
        </div>
        <span className="pill pill-flat">RNG {forecast.distance}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
          <span className={defender.owner === 'p1' ? 'text-p1' : 'text-p2'}>
            {defender.owner === 'p1' ? '▲' : '▼'}
          </span>
          <strong className="font-display" style={{ fontSize: '0.86rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {defender.name}
          </strong>
          <UnitSwatch unitClass={defender.unitClass} size="sm" />
        </div>
      </div>

      {/* Post-hit HP Bar Preview + Model KO ticks */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--type-micro)', marginBottom: 3 }}>
          <span className="text-secondary">
            HP {defender.hp}/{defender.maxHp} →{' '}
            <strong className={forecast.isLethal ? 'text-danger' : 'text-primary'}>
              {afterHp}
            </strong>
          </span>
          {forecast.isLethal ? (
            <span className="pill pill-danger">☠ LETHAL</span>
          ) : forecast.critIsLethal ? (
            <span className="pill pill-warn">CRIT LETHAL</span>
          ) : (
            <span className="pill pill-bull">NO COUNTER</span>
          )}
        </div>
        <div className="forecast-hp-track">
          <div
            className="forecast-hp-base"
            style={{
              width: `${afterPct}%`,
              background: defender.owner === 'p1' ? 'var(--p1-primary)' : 'var(--p2-primary)',
            }}
          />
          <div
            className="forecast-hp-delta"
            style={{ left: `${afterPct}%`, width: `${deltaPct}%` }}
          />
          {defender.baseModels === 3 && (
            <>
              <div className="forecast-model-tick" style={{ left: '34%' }} title="1 model remaining" />
              <div className="forecast-model-tick" style={{ left: '67%' }} title="2 models remaining" />
            </>
          )}
          {defender.baseModels === 2 && (
            <div className="forecast-model-tick" style={{ left: '51%' }} title="1 model remaining" />
          )}
        </div>
      </div>

      {/* Core Numbers */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, textAlign: 'center' }}>
        <div style={{ padding: '4px 6px', borderRadius: 4, background: 'var(--surface-inset)' }}>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>DMG</div>
          <strong style={{ fontSize: '1.05rem', color: 'var(--text-primary)' }}>
            {forecast.expectedDamage}
          </strong>
          <div className="text-hype" style={{ fontSize: 'var(--type-micro)' }}>
            CRIT {forecast.critDamage}
          </div>
        </div>
        <div style={{ padding: '4px 6px', borderRadius: 4, background: 'var(--surface-inset)' }}>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>HIT</div>
          <strong style={{ fontSize: '1.05rem', color: forecast.hitPct >= 80 ? 'var(--bull-text)' : forecast.hitPct >= 60 ? 'var(--hype-primary)' : 'var(--bear-text)' }}>
            {forecast.hitPct}%
          </strong>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
            {coverBypassed ? 'NO PEN' : `${forecast.terrainHitPenaltyPct}% CVR`}
          </div>
        </div>
        <div style={{ padding: '4px 6px', borderRadius: 4, background: 'var(--surface-inset)' }}>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>CRIT</div>
          <strong style={{ fontSize: '1.05rem', color: 'var(--hype-primary)' }}>
            {forecast.critPct}%
          </strong>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
            1.5× DMG
          </div>
        </div>
      </div>

      {/* Breakdown Chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        <span className="pill pill-flat">NO COUNTER</span>
        {forecast.terrainDefBonus !== 0 && (
          <span className="pill pill-indigo">
            CVR {forecast.terrainDefBonus > 0 ? `+${forecast.terrainDefBonus}` : forecast.terrainDefBonus} DEF
          </span>
        )}
        {coverBypassed && forecast.terrainDefBonus > 0 && (
          <span className="pill pill-bull">COVER BYPASSED</span>
        )}
        {forecast.highGroundModifierPct !== 0 && (
          <span className="pill pill-warn">
            HG {forecast.highGroundModifierPct > 0 ? `+${forecast.highGroundModifierPct}%` : `${forecast.highGroundModifierPct}%`}
          </span>
        )}
        {forecast.modifiers.slice(0, 5).map((m, i) => (
          <span key={i} className="pill pill-hype">
            {m}
          </span>
        ))}
      </div>

      {!forecast.canAttack && (
        <div className="pill pill-danger" style={{ whiteSpace: 'normal' }}>
          Cannot attack: {forecast.reason?.replace(/_/g, ' ') ?? 'OUT OF RANGE'}
        </div>
      )}
    </aside>
  );
};
