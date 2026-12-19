/**
 * Nasdaqia Tactics Online v1 — Army Builder Screen
 * Persistent `localStorage` custom rosters (up to 20), curated faction presets for all 5 Goddesses
 * across Small/Medium/Large tiers, cost curve, class distribution, synergy checklist, and
 * Base64url share-code import/export.
 */

import React, { useMemo, useState } from 'react';
import { FACTION_LIST } from '../core';
import type { Faction, MatchTierId } from '../core';
import { useGameStore } from '../state/gameStore';
import { ARMY_PRESETS, getPresetsByFaction } from '../state/presets';
import {
  analyzeArmyRoster,
  decodeArmyCode,
  deleteSavedArmy,
  encodeArmyCode,
  loadSavedArmies,
  upsertSavedArmy,
} from '../state/savedArmies';
import type { SavedArmy } from '../state/savedArmies';
import { TickerRibbon } from './TickerRibbon';
import { UnitSwatch, formatCost, resolveSpritePath } from './uiIcons';

export const ArmyBuilderScreen: React.FC = () => {
  const { data, spriteIndex, marketFeed, setScreen, pushToast } = useGameStore();
  const [savedList, setSavedList] = useState<SavedArmy[]>(() => loadSavedArmies());
  const [faction, setFaction] = useState<Faction>('Appla');
  const [tier, setTier] = useState<MatchTierId>('medium_ranked');
  const [rosterName, setRosterName] = useState('My Custom Deck');
  const [unitIds, setUnitIds] = useState<string[]>(() => [...ARMY_PRESETS[5].unitIds]);
  const [importText, setImportText] = useState('');

  if (!data) return null;

  const tierCfg = data.config.match_tiers[tier];
  const analytics = useMemo(() => analyzeArmyRoster(unitIds, data), [data, unitIds]);

  const catalog = useMemo(() => {
    const base = data.units.units.filter((u) => u.faction === faction);
    const execs = data.executives.executives.filter((e) => e.faction === faction);
    const sigs = data.signatures.signatures.filter((s) => s.faction === faction);
    return [...sigs, ...execs, ...base];
  }, [data, faction]);

  const copyMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const id of unitIds) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [unitIds]);

  const maxBucket = Math.max(1, ...analytics.costBuckets);

  const handleSave = () => {
    const next = upsertSavedArmy({ name: rosterName, faction, tier, unitIds });
    setSavedList(next);
    pushToast(`Saved "${rosterName}" (${formatCost(analytics.totalCost)})`, 'bull');
  };

  const handleExport = async () => {
    const code = encodeArmyCode({ name: rosterName, faction, tier, unitIds });
    setImportText(code);
    try {
      await navigator.clipboard.writeText(code);
      pushToast('Copied shareable Base64url deck code!', 'bull');
    } catch {
      pushToast('Deck code generated in import box below.', 'info');
    }
  };

  const handleImport = () => {
    const decoded = decodeArmyCode(importText);
    if (!decoded) {
      pushToast('Invalid deck code or JSON.', 'error');
      return;
    }
    setRosterName(decoded.name);
    setFaction(decoded.faction);
    setTier(decoded.tier);
    setUnitIds(decoded.unitIds);
    pushToast(`Imported "${decoded.name}"!`, 'bull');
  };

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
      />

      <div className="screen-header-bar">
        <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
          ARMY BUILDER
        </h1>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn btn-sm btn-primary" onClick={handleSave}>
            💾 Save Roster
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setScreen('title')}>
            ← Title
          </button>
        </div>
      </div>

      <div className="screen-scroll" style={{ alignItems: 'stretch' }}>
        <div style={{ width: '100%', maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Controls Strip */}
          <div className="budget-bar">
            <input
              type="text"
              value={rosterName}
              onChange={(e) => setRosterName(e.target.value)}
              className="input-field"
              style={{ maxWidth: 210, minHeight: 34 }}
              aria-label="Roster name"
            />
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {FACTION_LIST.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`btn btn-sm ${faction === f ? 'btn-active' : ''}`}
                  onClick={() => setFaction(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {(['small', 'medium_ranked', 'large'] as MatchTierId[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`btn btn-sm ${tier === t ? 'btn-active' : ''}`}
                  onClick={() => setTier(t)}
                >
                  {t === 'small' ? '$24' : t === 'medium_ranked' ? '$48' : '$72'}
                </button>
              ))}
            </div>
            <strong
              className={`font-mono tnum ${analytics.totalCost > tierCfg.funding_cap_usd ? 'text-bear' : 'text-hype'}`}
            >
              {formatCost(analytics.totalCost)} / {formatCost(tierCfg.funding_cap_usd)}
            </strong>
          </div>

          {/* Analytics Row */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
            <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
              <div className="rail-section-title" style={{ marginBottom: 6 }}>Funding Cost Curve ($0–$10+)</div>
              <div className="cost-curve tnum">
                {analytics.costBuckets.map((cnt, i) => (
                  <div key={i} className="cost-bar-col">
                    <div
                      className="cost-bar-fill"
                      style={{ height: `${(cnt / maxBucket) * 100}%`, opacity: cnt > 0 ? 1 : 0.18 }}
                      title={`$${i}${i === 10 ? '+' : ''}: ${cnt} units`}
                    />
                    <span className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)' }}>
                      {i === 10 ? '10+' : i}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-card)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="rail-section-title">Synergy Checklist</div>
              {analytics.synergies.map((syn) => (
                <div key={syn.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 'var(--type-micro)' }}>
                  <span className={syn.ok ? 'text-bull' : 'text-warn'}>
                    {syn.ok ? '✓' : '⚠'} {syn.label}
                  </span>
                  <span className="text-muted">{syn.hint}</span>
                </div>
              ))}
            </div>

            <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-card)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="rail-section-title">Share Code / JSON</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="Paste deck code or JSON..."
                  className="input-field font-mono"
                  style={{ minHeight: 30, fontSize: 'var(--type-micro)' }}
                />
                <button type="button" className="btn btn-sm" onClick={() => void handleExport()}>
                  Export
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={handleImport}>
                  Import
                </button>
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {getPresetsByFaction(faction).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setTier(p.tier);
                      setRosterName(p.name);
                      setUnitIds([...p.unitIds]);
                    }}
                  >
                    Preset: {p.name} ({p.tier === 'small' ? '$24' : p.tier === 'medium_ranked' ? '$48' : '$72'})
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Saved Rosters */}
          {savedList.length > 0 && (
            <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-card)', border: '1px solid var(--border-hairline)' }}>
              <div className="rail-section-title" style={{ marginBottom: 6 }}>
                Saved Custom Armies ({savedList.length}/20)
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {savedList.map((a) => (
                  <div key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 6px', borderRadius: 'var(--radius-xs)', background: 'var(--surface-inset)', border: '1px solid var(--border-default)' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      style={{ minHeight: 24, padding: '0 4px' }}
                      onClick={() => {
                        setRosterName(a.name);
                        setFaction(a.faction);
                        setTier(a.tier);
                        setUnitIds([...a.unitIds]);
                      }}
                    >
                      {a.name} ({a.faction} · {a.tier === 'small' ? '$24' : a.tier === 'medium_ranked' ? '$48' : '$72'})
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost text-danger"
                      style={{ minHeight: 22, padding: '0 4px' }}
                      aria-label={`Delete ${a.name}`}
                      onClick={() => setSavedList(deleteSavedArmy(a.id))}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Split Catalog / Cart */}
          <div className="draft-split" style={{ minHeight: 360 }}>
            <div className="draft-roster-grid">
              {catalog.map((u) => {
                const cnt = copyMap.get(u.id) ?? 0;
                const sprite = resolveSpritePath(spriteIndex, u.id, 'idle');
                return (
                  <div key={u.id} className={`draft-unit-card ${cnt > 0 ? 'is-picked' : ''}`}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <div className="draft-unit-thumb">
                        {sprite ? <img src={sprite} alt={u.name} loading="lazy" /> : <UnitSwatch unitClass={u.class} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong className="font-display" style={{ fontSize: '0.88rem' }}>{u.name}</strong>
                        <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)' }}>
                          {u.class} · {formatCost(u.cost)}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="font-mono text-muted tnum" style={{ fontSize: 'var(--type-micro)' }}>
                        Copies: {cnt}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {cnt > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setUnitIds((prev) => {
                                const idx = prev.lastIndexOf(u.id);
                                if (idx === -1) return prev;
                                const next = [...prev];
                                next.splice(idx, 1);
                                return next;
                              })
                            }
                          >
                            −
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => setUnitIds((prev) => [...prev, u.id])}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="draft-cart">
              <div className="drawer-header" style={{ padding: '8px 12px' }}>
                <span className="font-display" style={{ fontSize: '0.92rem', fontWeight: 700 }}>
                  ROSTER ({unitIds.length})
                </span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setUnitIds([])}>
                  Clear
                </button>
              </div>
              <div className="scroll-y" style={{ flex: 1, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {Array.from(copyMap.entries()).map(([id, cnt]) => {
                  const def = data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
                  if (!def) return null;
                  return (
                    <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 7px', background: 'var(--surface-inset)', borderRadius: 4, fontSize: 'var(--type-micro)' }}>
                      <UnitSwatch unitClass={def.class} size="sm" />
                      <span style={{ flex: 1 }}>{def.name}</span>
                      <span className="font-mono text-hype tnum">{formatCost(def.cost * cnt)}</span>
                      <span className="pill pill-flat tnum">×{cnt}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
