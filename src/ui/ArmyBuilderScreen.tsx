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
import { FACTION_META, UnitSwatch, formatCost, resolveSpritePath } from './uiIcons';

export const ArmyBuilderScreen: React.FC = () => {
  const { data, spriteIndex, marketFeed, setScreen, pushToast, syncSavedArmiesNow } = useGameStore();
  const [savedList, setSavedList] = useState<SavedArmy[]>(() => loadSavedArmies());
  const [faction, setFaction] = useState<Faction>('Appla');
  const [tier, setTier] = useState<MatchTierId>('medium_ranked');
  const [rosterName, setRosterName] = useState('My Custom Deck');
  const [unitIds, setUnitIds] = useState<string[]>(() => [...ARMY_PRESETS[5].unitIds]);
  const [importText, setImportText] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const analytics = useMemo(
    () => (data ? analyzeArmyRoster(unitIds, data) : null),
    [data, unitIds]
  );

  const catalog = useMemo(() => {
    if (!data) return [];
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

  const counts = useMemo(() => {
    let squads = 0;
    let execs = 0;
    let sigs = 0;
    let fodder = 0;
    let maxCopy = 0;
    if (data) {
      for (const [id, cnt] of copyMap.entries()) {
        if (cnt > maxCopy) maxCopy = cnt;
        const u = data.unitsById[id];
        const ex = data.executivesById[id];
        const sig = data.signaturesById[id];
        if (u) {
          squads += cnt;
          if (u.class === 'Death Fodder') fodder += cnt;
        } else if (ex) {
          execs += cnt;
        } else if (sig) {
          sigs += cnt;
        }
      }
    }
    return { squads, execs, sigs, fodder, maxCopy };
  }, [copyMap, data]);

  if (!data || !analytics) return null;

  const tierCfg = data.config.match_tiers[tier];

  const maxBucket = Math.max(1, ...analytics.costBuckets);
  const isOverBudget = analytics.totalCost > tierCfg.funding_cap_usd;
  const capPct = Math.min(100, (analytics.totalCost / Math.max(1, tierCfg.funding_cap_usd)) * 100);

  const handleSave = () => {
    const next = upsertSavedArmy({ name: rosterName.trim() || 'Untitled Deck', faction, tier, unitIds });
    setSavedList(next);
    void syncSavedArmiesNow();
    pushToast(`Saved "${rosterName.trim() || 'Untitled Deck'}" (${formatCost(analytics.totalCost)})`, 'bull');
  };

  const handleExport = async () => {
    const code = encodeArmyCode({ name: rosterName, faction, tier, unitIds });
    setImportText(code);
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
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
    void syncSavedArmiesNow();
    pushToast(`Imported "${decoded.name}"!`, 'bull');
  };

  const switchFactionAndPreset = (nextFaction: Faction) => {
    setFaction(nextFaction);
    const matchingPreset = getPresetsByFaction(nextFaction).find((p) => p.tier === tier);
    if (matchingPreset && unitIds.length === 0) {
      setRosterName(matchingPreset.name);
      setUnitIds([...matchingPreset.unitIds]);
    }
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
          <button
            type="button"
            className="btn btn-sm btn-primary btn-touch"
            disabled={unitIds.length === 0}
            title={unitIds.length === 0 ? 'Add at least 1 unit before saving' : 'Save roster to localStorage'}
            onClick={handleSave}
          >
            💾 Save Roster
          </button>
          <button type="button" className="btn btn-sm btn-touch" onClick={() => setScreen('title')}>
            ← Title
          </button>
        </div>
      </div>

      <div className="screen-scroll" style={{ alignItems: 'stretch' }}>
        <div style={{ width: '100%', maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Controls Strip + Instant Cap Badges */}
          <div className="budget-bar tnum">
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
                  data-faction={FACTION_META[f].key}
                  className={`btn btn-sm ${faction === f ? 'btn-active' : ''}`}
                  style={faction === f ? { borderColor: 'var(--fac-primary, var(--accent-primary))' } : undefined}
                  onClick={() => switchFactionAndPreset(f)}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 280px', flexWrap: 'wrap' }}>
              <strong className={`font-mono tnum ${isOverBudget ? 'text-bear' : 'text-hype'}`}>
                {formatCost(analytics.totalCost)} / {formatCost(tierCfg.funding_cap_usd)}
              </strong>
              <div className="budget-gauge-track" style={{ minWidth: 80 }}>
                <div className={`budget-gauge-fill ${isOverBudget ? 'is-over' : ''}`} style={{ width: `${capPct}%` }} />
              </div>
              <span className={`pill ${counts.squads > tierCfg.max_squads ? 'pill-danger' : 'pill-flat'}`}>
                Squads {counts.squads}/{tierCfg.max_squads}
              </span>
              <span className={`pill ${counts.execs > tierCfg.max_executives ? 'pill-danger' : tierCfg.max_executives === 0 ? 'pill-flat' : 'pill-hype'}`}>
                Exec {counts.execs}/{tierCfg.max_executives}
              </span>
              <span className={`pill ${counts.sigs > tierCfg.max_signatures ? 'pill-danger' : tierCfg.max_signatures === 0 ? 'pill-flat' : 'pill-indigo'}`}>
                Sig 2×2 {counts.sigs}/{tierCfg.max_signatures}
              </span>
              <span className={`pill ${counts.maxCopy > 3 ? 'pill-danger' : 'pill-flat'}`}>
                Copy {counts.maxCopy}/3
              </span>
              <span className={`pill ${counts.fodder > 4 ? 'pill-danger' : 'pill-flat'}`}>
                Fodder {counts.fodder}/4
              </span>
            </div>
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
              <div className="rail-section-title">1-Click {faction} Presets &amp; Share Code</div>
              <div className="builder-preset-strip">
                {getPresetsByFaction(faction).map((p) => {
                  const isActivePreset =
                    tier === p.tier &&
                    rosterName === p.name &&
                    unitIds.length === p.unitIds.length;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn btn-sm ${isActivePreset ? 'btn-active' : ''}`}
                      onClick={() => {
                        setTier(p.tier);
                        setRosterName(p.name);
                        setUnitIds([...p.unitIds]);
                        pushToast(`Loaded preset "${p.name}"`, 'info');
                      }}
                    >
                      ⚡ {p.name} ({p.tier === 'small' ? '$24' : p.tier === 'medium_ranked' ? '$48' : '$72'})
                    </button>
                  );
                })}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="Paste deck code or JSON..."
                  className="input-field font-mono"
                  style={{ minHeight: 30, fontSize: 'var(--type-micro)' }}
                />
                <button
                  type="button"
                  className={`btn btn-sm ${copiedCode ? 'btn-copy-ok' : ''}`}
                  disabled={unitIds.length === 0}
                  onClick={() => void handleExport()}
                >
                  {copiedCode ? '✓ Copied' : 'Export'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!importText.trim()}
                  title={!importText.trim() ? 'Paste a Base64url deck code or JSON first' : 'Import roster code'}
                  onClick={handleImport}
                >
                  Import
                </button>
              </div>
            </div>
          </div>

          {/* Saved Rosters */}
          {savedList.length > 0 && (
            <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-card)', border: '1px solid var(--border-hairline)' }}>
              <div className="rail-section-title" style={{ marginBottom: 8 }}>
                Saved Custom Armies ({savedList.length}/20)
              </div>
              <div className="builder-saved-grid">
                {savedList.map((a) => (
                  <div
                    key={a.id}
                    data-faction={FACTION_META[a.faction].key}
                    className="saved-army-card"
                  >
                    <button
                      type="button"
                      style={{ flex: 1, minWidth: 0, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2 }}
                      onClick={() => {
                        setRosterName(a.name);
                        setFaction(a.faction);
                        setTier(a.tier);
                        setUnitIds([...a.unitIds]);
                        pushToast(`Loaded "${a.name}"`, 'info');
                      }}
                    >
                      <strong className="font-display" style={{ fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {a.name}
                      </strong>
                      <span className="font-mono text-muted tnum" style={{ fontSize: 'var(--type-micro)' }}>
                        {a.faction} · {a.tier === 'small' ? '$24' : a.tier === 'medium_ranked' ? '$48' : '$72'} · {a.unitIds.length} units
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost text-danger"
                      style={{ minHeight: 28, minWidth: 28, padding: '0 6px' }}
                      aria-label={`Delete ${a.name}`}
                      title={`Delete ${a.name}`}
                      onClick={() => {
                        setSavedList(deleteSavedArmy(a.id));
                        void syncSavedArmiesNow();
                      }}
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
                const maxCopies = u.class === 'Executive' || u.class === 'Signature' ? 1 : 3;
                const isExecLocked = u.class === 'Executive' && tierCfg.max_executives === 0;
                const isSigLocked = u.class === 'Signature' && tierCfg.max_signatures === 0;
                const isMaxCopy = cnt >= maxCopies;
                const locked = isExecLocked || isSigLocked;
                const addTitle = isExecLocked
                  ? `Executives locked in ${tier.replace('_', ' ')} tier`
                  : isSigLocked
                    ? `2×2 Signatures locked in ${tier.replace('_', ' ')} tier`
                    : isMaxCopy
                      ? `Copy limit reached (${cnt}/${maxCopies})`
                      : `Add ${u.name} (${formatCost(u.cost)})`;
                const sprite = resolveSpritePath(spriteIndex, u.id, 'idle');
                return (
                  <div
                    key={u.id}
                    data-faction={FACTION_META[u.faction].key}
                    className={`draft-unit-card ${cnt > 0 ? 'is-picked' : ''}`}
                    style={{ opacity: locked ? 0.56 : 1 }}
                  >
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <div className="draft-unit-thumb">
                        {sprite ? <img src={sprite} alt={u.name} loading="lazy" /> : <UnitSwatch unitClass={u.class} />}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong className="font-display" style={{ fontSize: '0.88rem', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {u.name}
                        </strong>
                        <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <UnitSwatch unitClass={u.class} size="sm" />
                          <span>{u.class} · {formatCost(u.cost)}</span>
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className={`font-mono tnum ${locked || isMaxCopy ? 'text-warn' : 'text-muted'}`} style={{ fontSize: 'var(--type-micro)' }}>
                        {locked ? '🔒 Tier Locked' : `Copy ${cnt}/${maxCopies}`}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {cnt > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-touch"
                            aria-label={`Remove ${u.name}`}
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
                          className="btn btn-sm btn-primary btn-touch"
                          disabled={locked || isMaxCopy}
                          title={addTitle}
                          aria-label={`Add ${u.name}`}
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
                {unitIds.length === 0 && (
                  <div className="text-muted" style={{ fontSize: 'var(--type-micro)', padding: 12, textAlign: 'center' }}>
                    Empty roster — add units or click a 1-click faction preset above.
                  </div>
                )}
                {Array.from(copyMap.entries()).map(([id, cnt]) => {
                  const def = data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
                  if (!def) return null;
                  const maxCopies = data.executivesById[id] || data.signaturesById[id] ? 1 : 3;
                  return (
                    <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 7px', background: 'var(--surface-inset)', borderRadius: 4, fontSize: 'var(--type-micro)' }}>
                      <UnitSwatch unitClass={def.class} size="sm" />
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{def.name}</span>
                      <span className="font-mono text-hype tnum">{formatCost(def.cost * cnt)}</span>
                      <span className={`pill tnum ${cnt > maxCopies ? 'pill-danger' : 'pill-flat'}`}>{cnt}/{maxCopies}</span>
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
