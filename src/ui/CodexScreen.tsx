/**
 * Nasdaqia Tactics Online v1 — Codex / Unit Gallery (ALL 141 Canonical Entities!)
 * 120 base squads + 10 Executives + 5 Signatures + 1 MET-TOK-1 Mini-Daemon + 5 Goddesses
 * Idle / Attack / Reaction cutout viewer + Goddess Human / Hyperscale / Cut-In art switcher.
 */

import React, { useMemo, useRef, useState } from 'react';
import { FACTION_LIST, assetUrl, formatSquadAtkPct, getGoddessMarketModifier } from '../core';
import type { AnyUnitDef, Faction, UnitClass } from '../core';
import { resolveModelSpritePath, useGameStore } from '../state/gameStore';
import { TickerRibbon } from './TickerRibbon';
import { FACTION_META, UnitSwatch, formatCost, formatSignedPct, getBuffTierDisplay, resolveSpritePath } from './uiIcons';
import { useDialogA11y } from './useDialogA11y';

type CodexCategory = 'ALL' | 'goddess' | 'executive' | 'signature' | 'base' | 'token';

export const CodexScreen: React.FC = () => {
  const { data, spriteIndex, marketFeed, setScreen, isMobile, viewportSize } = useGameStore();
  const [factionFilter, setFactionFilter] = useState<'ALL' | Faction>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<CodexCategory>('ALL');
  const [classFilter, setClassFilter] = useState<'ALL' | UnitClass>('ALL');
  const [search, setSearch] = useState('');
  const [artVariant, setArtVariant] = useState<'idle' | 'attack' | 'reaction' | 'hyperscaleIdle' | 'hyperscaleAttack' | 'hyperscaleReaction' | 'hyperscaleCutin'>('idle');
  const [codexModels, setCodexModels] = useState<number | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [inspectorModalOpen, setInspectorModalOpen] = useState(false);
  const inspectorRef = useRef<HTMLElement | null>(null);
  const useModalInspector = isMobile || viewportSize.w < 1024 || viewportSize.h < 540;

  useDialogA11y({
    open: useModalInspector && inspectorModalOpen,
    onClose: () => setInspectorModalOpen(false),
    containerRef: inspectorRef,
  });

  const allEntities = useMemo<Array<{ def: AnyUnitDef; category: Exclude<CodexCategory, 'ALL'> }>>(() => {
    if (!data) return [];
    const list: Array<{ def: AnyUnitDef; category: Exclude<CodexCategory, 'ALL'> }> = [];
    for (const g of data.goddesses.goddesses) list.push({ def: g, category: 'goddess' });
    for (const s of data.signatures.signatures) list.push({ def: s, category: 'signature' });
    for (const t of data.signatures.spawn_tokens) list.push({ def: t, category: 'token' });
    for (const e of data.executives.executives) list.push({ def: e, category: 'executive' });
    for (const u of data.units.units) list.push({ def: u, category: 'base' });
    return list;
  }, [data]);

  const [selectedId, setSelectedId] = useState<string>('APP-GOD-1');

  const counters = useMemo(() => {
    const byFaction: Record<string, number> = {};
    const byClass: Record<string, number> = {};
    const byCategory: Record<string, number> = {};
    for (const { def, category } of allEntities) {
      byFaction[def.faction] = (byFaction[def.faction] ?? 0) + 1;
      byCategory[category] = (byCategory[category] ?? 0) + 1;
      const cls = 'class' in def ? def.class : 'Goddess';
      byClass[cls] = (byClass[cls] ?? 0) + 1;
    }
    return { byFaction, byClass, byCategory };
  }, [allEntities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEntities.filter(({ def, category }) => {
      if (factionFilter !== 'ALL' && def.faction !== factionFilter) return false;
      if (categoryFilter !== 'ALL' && category !== categoryFilter) return false;
      const cls = 'class' in def ? def.class : 'Goddess';
      if (classFilter !== 'ALL' && cls !== classFilter) return false;
      if (q) {
        const hay = `${def.id} ${def.name} ${def.faction} ${cls}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEntities, categoryFilter, classFilter, factionFilter, search]);

  const selected = useMemo(() => {
    return allEntities.find((e) => e.def.id === selectedId) ?? allEntities[0] ?? null;
  }, [allEntities, selectedId]);

  if (!data) return null;

  const selDef = selected?.def;
  const selClass: UnitClass = selDef ? ('class' in selDef ? selDef.class : 'Goddess') : 'Soldier';
  const selIsGoddess = selected?.category === 'goddess';
  const selBaseModels = selDef?.models ?? 1;
  const selActiveModels =
    selBaseModels > 1 && codexModels !== null && codexModels >= 1 && codexModels <= selBaseModels
      ? codexModels
      : selBaseModels;
  const selIsStandardPose = artVariant === 'idle' || artVariant === 'attack' || artVariant === 'reaction';
  const selEntry = selDef && spriteIndex ? spriteIndex.sprites[selDef.id] : undefined;
  const selUsingReducedModel = selBaseModels > 1 && selActiveModels < selBaseModels && selIsStandardPose;
  const selHasExactVariant = selUsingReducedModel
    ? Boolean(selEntry?.modelVariants?.[String(selActiveModels) as '1' | '2']?.[artVariant as 'idle' | 'attack' | 'reaction'])
    : Boolean(selEntry?.[artVariant]);
  const selSpriteUrl = selDef
    ? selUsingReducedModel
      ? (() => {
          const rel = resolveModelSpritePath(
            spriteIndex,
            selDef.id,
            artVariant as 'idle' | 'attack' | 'reaction',
            { isHyperscale: false, liveModels: selActiveModels, baseModels: selBaseModels }
          );
          return rel ? assetUrl(rel) : null;
        })()
      : resolveSpritePath(spriteIndex, selDef.id, artVariant)
    : null;
  const selImgKey = selDef ? `${selDef.id}:${artVariant}:m${selActiveModels}` : '';
  const selImgBroken = Boolean(selImgKey && brokenImages[selImgKey]);
  const hasFilters = factionFilter !== 'ALL' || categoryFilter !== 'ALL' || classFilter !== 'ALL' || search.trim().length > 0;

  const markBroken = (key: string) => {
    setBrokenImages((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  };

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
      />

      <div className="screen-header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
            CODEX GALLERY
          </h1>
          <span className="pill pill-indigo tnum">
            {filtered.length} / {allEntities.length} Entities
          </span>
        </div>
        <button type="button" className="btn btn-sm btn-touch" onClick={() => setScreen('title')}>
          ← Title
        </button>
      </div>

      <div className={`codex-layout ${useModalInspector ? 'is-modal-inspector' : ''}`}>
        {/* Left Filter Rail */}
        <aside className="scroll-y" style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${allEntities.length} entities...`}
              className="input-field"
              aria-label="Search codex entities"
            />
            {hasFilters && (
              <button
                type="button"
                className="btn btn-sm"
                title="Reset all Codex filters"
                onClick={() => {
                  setSearch('');
                  setFactionFilter('ALL');
                  setCategoryFilter('ALL');
                  setClassFilter('ALL');
                }}
              >
                Reset
              </button>
            )}
          </div>

          <div>
            <div className="rail-section-title" style={{ marginBottom: 4 }}>Faction</div>
            <div className="codex-counter-row">
              <button type="button" className={`btn btn-sm tnum ${factionFilter === 'ALL' ? 'btn-active' : ''}`} onClick={() => setFactionFilter('ALL')}>
                All ({allEntities.length})
              </button>
              {FACTION_LIST.map((f) => (
                <button
                  key={f}
                  type="button"
                  data-faction={FACTION_META[f].key}
                  className={`btn btn-sm tnum ${factionFilter === f ? 'btn-active' : ''}`}
                  style={factionFilter === f ? { borderColor: 'var(--fac-primary, var(--accent-primary))' } : undefined}
                  onClick={() => setFactionFilter(f)}
                >
                  {f} ({counters.byFaction[f] ?? 0})
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="rail-section-title" style={{ marginBottom: 4 }}>Category</div>
            <div className="codex-counter-row">
              {([
                ['ALL', `All (${allEntities.length})`],
                ['goddess', `Goddesses (${counters.byCategory.goddess ?? 0})`],
                ['signature', `Signatures (${counters.byCategory.signature ?? 0})`],
                ['executive', `Executives (${counters.byCategory.executive ?? 0})`],
                ['base', `Squads (${counters.byCategory.base ?? 0})`],
                ['token', `Tokens (${counters.byCategory.token ?? 0})`],
              ] as Array<[CodexCategory, string]>).map(([k, lbl]) => (
                <button key={k} type="button" className={`btn btn-sm tnum ${categoryFilter === k ? 'btn-active' : ''}`} onClick={() => setCategoryFilter(k)}>
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="rail-section-title" style={{ marginBottom: 4 }}>Class</div>
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value as 'ALL' | UnitClass)}
              className="input-field"
              aria-label="Filter by unit class"
            >
              <option value="ALL">All Classes ({allEntities.length})</option>
              <option value="Soldier">Soldier ({counters.byClass.Soldier ?? 0})</option>
              <option value="Tank">Tank ({counters.byClass.Tank ?? 0})</option>
              <option value="Long Distance">Long Distance ({counters.byClass['Long Distance'] ?? 0})</option>
              <option value="Fast Mover">Fast Mover ({counters.byClass['Fast Mover'] ?? 0})</option>
              <option value="Damage Dealer">Damage Dealer ({counters.byClass['Damage Dealer'] ?? 0})</option>
              <option value="Death Fodder">Death Fodder ({counters.byClass['Death Fodder'] ?? 0})</option>
              <option value="Special Forces">Special Forces ({counters.byClass['Special Forces'] ?? 0})</option>
              <option value="Siege">Siege ({counters.byClass.Siege ?? 0})</option>
              <option value="Executive">Executive ({counters.byClass.Executive ?? 0})</option>
              <option value="Signature">Signature 2×2 ({counters.byClass.Signature ?? 0})</option>
              <option value="Goddess">Goddess ({counters.byClass.Goddess ?? 0})</option>
              <option value="Death Fodder Token">Token ({counters.byClass['Death Fodder Token'] ?? 0})</option>
            </select>
          </div>
        </aside>

        {/* Center Gallery Grid */}
        <section className="scroll-y" style={{ paddingRight: 4 }} aria-label="Entity list">
          <div className="codex-grid">
            {filtered.map(({ def }) => {
              const cls: UnitClass = 'class' in def ? def.class : 'Goddess';
              const thumb = resolveSpritePath(spriteIndex, def.id, 'idle');
              const thumbKey = `${def.id}:thumb`;
              const active = selectedId === def.id;
              return (
                <button
                  key={def.id}
                  type="button"
                  className={`codex-card ${active ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedId(def.id);
                    setArtVariant('idle');
                    setCodexModels(null);
                    if (useModalInspector) setInspectorModalOpen(true);
                  }}
                >
                  {thumb && !brokenImages[thumbKey] ? (
                    <img
                      src={thumb}
                      alt={def.name}
                      loading="lazy"
                      onError={() => markBroken(thumbKey)}
                    />
                  ) : (
                    <div style={{ height: 68, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <UnitSwatch unitClass={cls} size="lg" showGlyph />
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
                    <UnitSwatch unitClass={cls} size="sm" />
                    <span className="font-display" style={{ fontSize: 'var(--type-micro)', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {def.name}
                    </span>
                  </div>
                  <div className="font-mono text-muted tnum" style={{ fontSize: 'var(--type-micro)' }}>
                    {def.id} · {def.cost === 0 && cls === 'Goddess' ? 'LDR' : formatCost(def.cost)}
                  </div>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="text-muted" style={{ gridColumn: '1 / -1', padding: 24, textAlign: 'center' }}>
                No entities match those filters. Click <strong>Reset</strong> to show all {allEntities.length}.
              </div>
            )}
          </div>
        </section>

        {/* Right Detail Inspector (inline on desktop; modal sheet on mobile/narrow viewports) */}
        {selDef && (!useModalInspector || inspectorModalOpen) && (
          <div
            className={useModalInspector ? 'modal-backdrop builder-inspector-backdrop' : undefined}
            style={useModalInspector ? undefined : { display: 'contents' }}
            onClick={
              useModalInspector
                ? (e) => {
                    if (e.target === e.currentTarget) setInspectorModalOpen(false);
                  }
                : undefined
            }
          >
            <aside
              ref={useModalInspector ? inspectorRef : undefined}
              className={`codex-detail scroll-y ${useModalInspector ? 'builder-inspector-modal' : ''}`}
              data-faction={FACTION_META[selDef.faction].key}
              role={useModalInspector ? 'dialog' : undefined}
              aria-modal={useModalInspector ? true : undefined}
              aria-label={useModalInspector ? `${selDef.name} Codex Details` : undefined}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="pill pill-indigo">{selDef.id}</span>
                  <span className="pill pill-hype">{selDef.faction} · {selClass}</span>
                </div>
                {useModalInspector && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost btn-touch"
                    onClick={() => setInspectorModalOpen(false)}
                    aria-label="Close entity details"
                  >
                    ×
                  </button>
                )}
              </div>

            <div
              className="codex-detail-preview"
              style={{
                background: 'radial-gradient(circle at 50% 70%, var(--fac-glow, rgba(129,140,248,0.2)), transparent 70%), var(--surface-inset)',
              }}
            >
              {selSpriteUrl && !selImgBroken ? (
                <img
                  key={selImgKey}
                  src={selSpriteUrl}
                  alt={`${selDef.name} ${artVariant}`}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                  onError={() => markBroken(selImgKey)}
                />
              ) : (
                <div className="codex-fallback-box">
                  <UnitSwatch unitClass={selClass} size="lg" showGlyph />
                  <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                    Standee artwork unavailable for {artVariant}
                  </span>
                </div>
              )}
              {!selHasExactVariant && selSpriteUrl && !selImgBroken && (
                <span
                  className="pill pill-flat"
                  style={{ position: 'absolute', bottom: 8, right: 8 }}
                >
                  {selUsingReducedModel ? 'Showing Full-Squad fallback' : 'Showing Idle fallback'}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              <button type="button" className={`btn btn-sm ${artVariant === 'idle' ? 'btn-active' : ''}`} onClick={() => setArtVariant('idle')}>
                Idle
              </button>
              <button type="button" className={`btn btn-sm ${artVariant === 'attack' ? 'btn-active' : ''}`} onClick={() => setArtVariant('attack')}>
                Attack
              </button>
              <button type="button" className={`btn btn-sm ${artVariant === 'reaction' ? 'btn-active' : ''}`} onClick={() => setArtVariant('reaction')}>
                Reaction
              </button>
              {selIsGoddess && (
                <>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleIdle' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleIdle')}>
                    Hyperscale
                  </button>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleAttack' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleAttack')}>
                    HS Attack
                  </button>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleReaction' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleReaction')}>
                    Hyper Hit
                  </button>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleCutin' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleCutin')}>
                    Cut-In
                  </button>
                </>
              )}
            </div>

            {selBaseModels > 1 && selIsStandardPose && (
              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}
                data-testid="codex-model-toggle-row"
              >
                {(selBaseModels === 3 ? [3, 2, 1] : [2, 1]).map((mCount) => {
                  const mult =
                    mCount === selBaseModels
                      ? 1.0
                      : selBaseModels === 3 && mCount === 2
                        ? 0.67
                        : selBaseModels === 3 && mCount === 1
                          ? 0.33
                          : 0.5;
                  const isActive = selActiveModels === mCount;
                  const label = mCount === 1 ? '1 Model' : `${mCount} Models`;
                  return (
                    <button
                      key={mCount}
                      type="button"
                      className={`btn btn-sm tnum ${isActive ? 'btn-active' : ''}`}
                      onClick={() => setCodexModels(mCount)}
                      data-testid={`codex-models-${mCount}`}
                    >
                      {label} ({formatSquadAtkPct(mult)})
                    </button>
                  );
                })}
              </div>
            )}

            <div>
              <h2 className="font-display" style={{ margin: 0, fontSize: '1.3rem' }}>{selDef.name}</h2>
              {'archetype' in selDef && (
                <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)' }}>
                  {selDef.archetype} · Form: {FACTION_META[selDef.faction].hyperForm}
                </div>
              )}
              {'parody_role' in selDef && (
                <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)' }}>
                  {selDef.parody_role}
                </div>
              )}
            </div>

            {'human_stats' in selDef ? (
              (() => {
                const mState = marketFeed?.state ?? null;
                const meta = FACTION_META[selDef.faction];
                const marketMod = mState ? getGoddessMarketModifier(mState, selDef.faction) : null;
                const snap = mState ? mState.tickers[meta.key as keyof typeof mState.tickers] : null;
                const buff = snap ? getBuffTierDisplay(snap.buff_tier) : null;
                const deltaTone = !marketMod ? 'flat' : marketMod.atk > 0 ? 'bull' : marketMod.atk < 0 ? 'bear' : 'flat';
                const fmtD = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '+0');
                const impactSummary = !marketMod
                  ? '0 ATK · 0 DEF'
                  : marketMod.atk > 0
                    ? `+${marketMod.atk} ATK · +${marketMod.def} DEF`
                    : marketMod.atk < 0
                      ? `${marketMod.atk} ATK · ${marketMod.def} DEF`
                      : '0 ATK · 0 DEF';
                return (
                  <>
                    <div className="stat-mini-grid stat-mini-grid--goddess tnum">
                      <div className="stat-mini-cell"><span className="text-muted">HP</span><strong>{selDef.human_stats.hp}</strong></div>
                      <div className="stat-mini-cell"><span className="text-muted">MOV</span><strong>{selDef.human_stats.mov}</strong></div>
                      <div className={`stat-mini-cell stat-mini-cell--market is-${deltaTone}`}>
                        <span className="text-muted">ATK</span>
                        <span className="stat-val-with-delta">
                          <strong>{selDef.human_stats.atk}</strong>
                          {marketMod && <span className={`stat-delta stat-delta--${deltaTone}`}>{fmtD(marketMod.atk)}</span>}
                        </span>
                      </div>
                      <div className={`stat-mini-cell stat-mini-cell--market is-${deltaTone}`}>
                        <span className="text-muted">DEF</span>
                        <span className="stat-val-with-delta">
                          <strong>{selDef.human_stats.def}</strong>
                          {marketMod && <span className={`stat-delta stat-delta--${deltaTone}`}>{fmtD(marketMod.def)}</span>}
                        </span>
                      </div>
                      <div className="stat-mini-cell"><span className="text-muted">LDR</span><strong>{selDef.human_stats.leadership}</strong></div>
                      <div className="stat-mini-cell"><span className="text-muted">BRV</span><strong>{selDef.human_stats.bravery}</strong></div>
                      <div className="stat-mini-cell"><span className="text-muted">RNG</span><strong>{selDef.range}</strong></div>
                    </div>
                    {marketMod && snap && buff && (
                      <div className={`goddess-market-strip goddess-market-strip--${deltaTone}`}>
                        <div className="goddess-market-strip-row">
                          <span className="goddess-market-price tnum">
                            {selDef.ticker} {snap.close > 0 ? `$${snap.close.toFixed(2)}` : 'NEUTRAL'} ({formatSignedPct(snap.daily_change_pct)})
                          </span>
                          <span className="goddess-market-tier">{buff.label}</span>
                        </div>
                        <div className="goddess-market-strip-row">
                          <span className="goddess-market-effect tnum">{impactSummary}</span>
                          {marketMod.startingHype > 0 && (
                            <span className="goddess-market-hype-chip tnum">+1H START</span>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()
            ) : (
              <div className="stat-mini-grid tnum">
                <div className="stat-mini-cell"><span className="text-muted">HP</span><strong>{selDef.hp}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">ATK</span><strong>{selDef.atk}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">DEF</span><strong>{selDef.def}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">MOV</span><strong>{selDef.mov}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">RNG</span><strong>{selDef.range}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">COST</span><strong>{formatCost(selDef.cost)}</strong></div>
              </div>
            )}

            {'passive' in selDef && selDef.passive && (
              <div style={{ padding: 8, background: 'var(--surface-inset)', borderRadius: 6, fontSize: 'var(--type-ui)' }}>
                <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)', marginBottom: 2 }}>
                  PASSIVE{selDef.passive.name ? `: ${selDef.passive.name}` : ''}
                </div>
                <div className="text-secondary">{selDef.passive.description}</div>
              </div>
            )}

            {'active_skills' in selDef && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div className="rail-section-title">Active Skills</div>
                {selDef.active_skills.map((s) => (
                  <div key={s.id} style={{ padding: 7, background: 'var(--surface-inset)', borderRadius: 6, fontSize: 'var(--type-micro)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                      <strong className="text-primary">{s.name}</strong>
                      <span className="font-mono text-hype tnum">{s.hype_cost}H / HS {s.hyperscale_hype_cost}H</span>
                    </div>
                    <div className="text-secondary">{s.description}</div>
                  </div>
                ))}
              </div>
            )}

            {'active' in selDef && selDef.active && (
              <div style={{ padding: 8, background: 'var(--surface-inset)', borderRadius: 6, fontSize: 'var(--type-ui)' }}>
                <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)', marginBottom: 2 }}>
                  ACTIVE: {selDef.active.name.replace(/\s*\([^)]*\)\s*$/, '')} ({selDef.active.hype_cost}H)
                </div>
                <div className="text-secondary">{selDef.active.description}</div>
              </div>
            )}

            {'traits' in selDef && selDef.traits.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {selDef.traits.map((tr, i) => (
                  <span key={i} className="pill pill-flat">{tr}</span>
                ))}
              </div>
            )}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};
