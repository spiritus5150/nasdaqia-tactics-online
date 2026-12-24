/**
 * Nasdaqia Tactics Online v1 — Zero-Click Combat Forecast Card (Into the Breach Precision)
 * Shows DMG, Hit%, Crit%, Lethal badge, post-hit HP delta bar w/ squad model KO ticks,
 * AP / Shield / Cover / Charge / Bravery / Closing Bell chips, NO COUNTER badge,
 * and Undo Lock / Exchange Flip warnings.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { formatSquadAtkPct, getSquadModelInfo } from '../core';
import type { CombatForecast, UnitInstance } from '../core';
import { UnitSwatch } from './uiIcons';

export interface CombatForecastCardProps {
  forecast: CombatForecast;
  attacker: UnitInstance;
  defender: UnitInstance;
  anchorPos?: { x: number; y: number } | null;
  saviorWillTrigger?: boolean;
  defenderMasked?: boolean;
}

const PAD = 12;
const EST_W = 326;
const EST_H = 252;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(Math.max(min, max), val));
}

function classifyModifierChip(mod: string): { cls: string; label: string } {
  const lower = mod.toLowerCase();
  if (lower.includes('armor-piercing') || lower.includes('ap ')) {
    return { cls: 'pill-danger', label: `AP · ${mod}` };
  }
  if (lower.includes('shield') || lower.includes('firewall')) {
    return { cls: 'pill-indigo', label: `SHIELD · ${mod}` };
  }
  if (lower.includes('flank') || lower.includes('toll') || lower.includes('crossing')) {
    return { cls: 'pill-warn', label: `FLANK · ${mod}` };
  }
  if (lower.includes('high ground') || lower.includes('uphill')) {
    return { cls: 'pill-warn', label: mod };
  }
  if (lower.includes('ignores cover') || lower.includes('skytag') || lower.includes('zero privacy')) {
    return { cls: 'pill-bull', label: mod };
  }
  return { cls: 'pill-hype', label: mod };
}

export const CombatForecastCard: React.FC<CombatForecastCardProps> = ({
  forecast,
  attacker,
  defender,
  anchorPos,
  saviorWillTrigger = false,
  defenderMasked = false,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: EST_W, h: EST_H });

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const w = Math.ceil(el.offsetWidth);
    const h = Math.ceil(el.offsetHeight);
    if (w > 0 && h > 0 && (Math.abs(w - size.w) > 2 || Math.abs(h - size.h) > 2)) {
      setSize({ w, h });
    }
  }, [forecast, attacker.instanceId, defender.instanceId, size.w, size.h]);

  const afterHp = Math.max(0, defender.hp - forecast.baseDamage);
  const currentPct = Math.max(0, Math.min(100, (defender.hp / Math.max(1, defender.maxHp)) * 100));
  const afterPct = Math.max(0, Math.min(100, (afterHp / Math.max(1, defender.maxHp)) * 100));
  const deltaPct = Math.max(0, currentPct - afterPct);

  const atkModelInfo = getSquadModelInfo(attacker);
  const defModelBefore = getSquadModelInfo(defender);
  const defAfterHitHp = afterHp;
  const defModelAfter = getSquadModelInfo({
    hp: defAfterHitHp,
    maxHp: defender.maxHp,
    baseModels: defender.baseModels,
  });
  const defModelsLost = Math.max(0, defModelBefore.models - defModelAfter.models);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const cardW = Math.min(size.w, vw - PAD * 2);
  const cardH = Math.min(size.h, vh - PAD * 2);

  let left = vw - cardW - PAD;
  let top = Math.max(54, PAD);
  if (anchorPos) {
    // Prefer right side of hovered tile; flip left if it would overflow right edge
    const preferRight = anchorPos.x + 28;
    const preferLeft = anchorPos.x - cardW - 22;
    if (preferRight + cardW + PAD <= vw) {
      left = preferRight;
    } else if (preferLeft >= PAD) {
      left = preferLeft;
    } else {
      left = vw - cardW - PAD;
    }
    top = anchorPos.y - Math.round(cardH * 0.25);
  }
  left = clamp(left, PAD, vw - cardW - PAD);
  top = clamp(top, Math.min(54, vh - cardH - PAD), vh - cardH - PAD);

  const rangedCoverBypassed =
    (forecast.isRanged || forecast.isSiege) &&
    forecast.modifiers.some((m) => m.toLowerCase().includes('ignore') || m.toLowerCase().includes('marksman'));
  const noHitPenalty =
    (!forecast.isRanged && !forecast.isSiege) ||
    rangedCoverBypassed ||
    forecast.terrainHitPenaltyPct === 0;

  const hasApMod = forecast.modifiers.some((m) => m.toLowerCase().includes('armor-piercing'));
  const hasShieldMod = forecast.modifiers.some((m) => m.toLowerCase().includes('shield') || m.toLowerCase().includes('firewall'));
  const hasHighGroundMod = forecast.modifiers.some((m) => m.toLowerCase().includes('high ground') || m.toLowerCase().includes('uphill'));
  const hasFlankToll =
    forecast.modifiers.some((m) => m.toLowerCase().includes('flank') || m.toLowerCase().includes('toll')) ||
    (attacker.tilesMovedThisTurn > 0 && attacker.effects.some((e) => e.kind.toLowerCase().includes('toll')));

  const stateClass = !forecast.canAttack
    ? 'is-blocked'
    : defenderMasked
      ? ''
      : forecast.isLethal
        ? 'is-lethal'
        : forecast.critIsLethal
          ? 'is-crit-lethal'
          : '';

  // Avoid repeating high-ground or cover chips already rendered explicitly
  const extraModifiers = forecast.modifiers.filter((m) => {
    const low = m.toLowerCase();
    if (low.includes('terrain cover (')) return false;
    if (hasHighGroundMod && forecast.highGroundModifierPct !== 0 && (low.includes('high ground (+') || low.includes('uphill melee'))) return false;
    return true;
  });

  return (
    <aside
      ref={cardRef}
      className={`forecast-card forecast-math tnum ${stateClass}`}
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
            {defenderMasked ? 'TwoDrive Syncing...' : defender.name}
          </strong>
          {!defenderMasked && <UnitSwatch unitClass={defender.unitClass} size="sm" />}
        </div>
      </div>

      {/* Post-hit HP Bar Preview + Model KO ticks */}
      {defenderMasked ? (
        <div data-testid="forecast-twodrive-masked">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            <span className="text-secondary">HP ?/?</span>
            <span className="pill pill-indigo">HIDDEN BY TWODRIVE</span>
          </div>
          <div className="forecast-hp-track">
            <div className="forecast-hp-base" style={{ width: '100%', background: 'rgba(148, 163, 184, 0.35)' }} />
          </div>
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 'var(--type-micro)', marginBottom: 4 }}>
            <span className="text-secondary">
              HP {defender.hp}/{defender.maxHp} →{' '}
              <strong className={forecast.isLethal ? 'text-danger' : 'text-primary'}>
                {afterHp}
              </strong>
              {defender.baseModels > 1 && (
                <span className="font-mono text-muted" style={{ marginLeft: 6 }} data-testid="forecast-models-delta">
                  MODELS {defModelBefore.models} -&gt; {defModelAfter.models}
                </span>
              )}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {defender.baseModels > 1 && !forecast.isLethal && defModelsLost > 0 && (
                <span className="pill pill-warn" data-testid="forecast-model-ko-pill">
                  MODEL KO (-{defModelsLost}) · {formatSquadAtkPct(defModelAfter.atkMultiplier)} ATK
                </span>
              )}
              {saviorWillTrigger && (
                <span className="pill pill-warn" data-testid="forecast-savior-pill">
                  SAVIOR +50% HP
                </span>
              )}
              {forecast.isLethal ? (
                <span className="pill pill-danger">LETHAL CHECK</span>
              ) : forecast.critIsLethal ? (
                <span className="pill pill-warn">CRIT LETHAL</span>
              ) : (
                <span className="pill pill-bull">NO COUNTER</span>
              )}
            </div>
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
      )}

      {/* Core Numbers */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, textAlign: 'center' }}>
        <div className="forecast-stat-box" title={defenderMasked ? 'Hidden by TwoDrive' : `Expected avg dmg: ${forecast.expectedDamage}`}>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>DMG</div>
          <strong style={{ fontSize: '1.08rem', color: !defenderMasked && forecast.isLethal ? '#ff8ea1' : 'var(--text-primary)' }}>
            {defenderMasked ? '?' : forecast.baseDamage}
          </strong>
          <div className="text-hype" style={{ fontSize: 'var(--type-micro)' }}>
            {defenderMasked ? 'CRIT ?' : `CRIT ${forecast.critDamage}`}
          </div>
        </div>
        <div className="forecast-stat-box">
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>HIT</div>
          <strong
            style={{
              fontSize: '1.08rem',
              color: defenderMasked
                ? 'var(--text-muted)'
                : forecast.hitPct >= 80
                  ? 'var(--bull-text)'
                  : forecast.hitPct >= 60
                    ? 'var(--hype-primary)'
                    : 'var(--bear-text)',
            }}
          >
            {defenderMasked ? '?%' : `${forecast.hitPct}%`}
          </strong>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
            {defenderMasked ? 'MASKED' : noHitPenalty ? 'NO PEN' : `${forecast.terrainHitPenaltyPct}% CVR`}
          </div>
        </div>
        <div className="forecast-stat-box">
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>CRIT</div>
          <strong style={{ fontSize: '1.08rem', color: defenderMasked ? 'var(--text-muted)' : 'var(--hype-primary)' }}>
            {defenderMasked ? '?%' : `${forecast.critPct}%`}
          </strong>
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
            1.5× DMG
          </div>
        </div>
      </div>

      {/* Breakdown Chips */}
      {defenderMasked ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          <span className="pill pill-indigo" style={{ whiteSpace: 'normal' }}>
            TWODRIVE HIDDEN — REVEAL (1H) FOR FORECAST
          </span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {attacker.baseModels > 1 && atkModelInfo.models < attacker.baseModels && (
            <span className="pill pill-warn" data-testid="forecast-attacker-squad-chip">
              SQUAD {atkModelInfo.models}/{attacker.baseModels} · {formatSquadAtkPct(atkModelInfo.atkMultiplier)} ATK
            </span>
          )}
          {(forecast.isLethal || forecast.critIsLethal) && (
            <span className="pill pill-flat">NO COUNTER</span>
          )}
          {forecast.isRanged && <span className="pill pill-flat">RANGED</span>}
          {forecast.isSiege && <span className="pill pill-warn">SIEGE</span>}
          {!hasApMod && attacker.traits.some((t) => t.toLowerCase().includes('pierc')) && (
            <span className="pill pill-danger">AP</span>
          )}
          {!hasShieldMod && defender.traits.some((t) => t.toLowerCase().includes('shield')) && (
            <span className="pill pill-indigo">SHIELD</span>
          )}
          {forecast.terrainDefBonus !== 0 && (
            <span className="pill pill-indigo">
              CVR {forecast.terrainDefBonus > 0 ? `+${forecast.terrainDefBonus}` : forecast.terrainDefBonus} DEF
            </span>
          )}
          {rangedCoverBypassed && (
            <span className="pill pill-bull">COVER PEN BYPASSED</span>
          )}
          {forecast.highGroundModifierPct !== 0 && (
            <span className="pill pill-warn">
              HG {forecast.highGroundModifierPct > 0 ? `+${forecast.highGroundModifierPct}%` : `${forecast.highGroundModifierPct}%`}
            </span>
          )}
          {(forecast.highGroundRangeBonus ?? 0) > 0 && (
            <span className="pill pill-warn">
              HG +{forecast.highGroundRangeBonus} RNG
            </span>
          )}
          {hasFlankToll && (
            <span className="pill pill-warn">FLANK TOLL</span>
          )}
          {extraModifiers.slice(0, 5).map((m, i) => {
            const chip = classifyModifierChip(m);
            return (
              <span key={i} className={`pill ${chip.cls}`}>
                {chip.label}
              </span>
            );
          })}
        </div>
      )}

      {!forecast.canAttack && (
        forecast.reason === 'HIGH_GROUND_TARGET_BLOCKED' ? (
          <div className="pill pill-warn" style={{ whiteSpace: 'normal' }} data-testid="hg-melee-blocked-banner">
            HIGH GROUND — MELEE BLOCKED · CLICK TO DEMOLISH BUILDING
          </div>
        ) : (
          <div className="pill pill-danger" style={{ whiteSpace: 'normal' }}>
            Cannot attack: {forecast.reason?.replace(/_/g, ' ') ?? 'OUT OF RANGE'}
          </div>
        )
      )}
    </aside>
  );
};
