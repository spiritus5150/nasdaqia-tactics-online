/**
 * Nasdaqia Tactics Online v1 — Codex / Unit Gallery (ALL 141 Canonical Entities!)
 * 120 base squads + 10 Executives + 5 Signatures + 1 MET-TOK-1 Mini-Daemon + 5 Goddesses
 * Idle / Attack / Reaction cutout viewer + Goddess Human / Hyperscale / Cut-In art switcher.
 */

import React, { useMemo, useState } from 'react';
import { FACTION_LIST } from '../core';
import type { AnyUnitDef, Faction, UnitClass } from '../core';
import { useGameStore } from '../state/gameStore';
import { TickerRibbon } from './TickerRibbon';
import { FACTION_META, UnitSwatch, formatCost, resolveSpritePath } from './uiIcons';

type CodexCategory = 'ALL' | 'goddess' | 'executive' | 'signature' | 'base' | 'token';

export const CodexScreen: React.FC = () => {
  const { data, spriteIndex, marketFeed, setScreen } = useGameStore();
  const [factionFilter, setFactionFilter] = useState<'ALL' | Faction>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<CodexCategory>('ALL');
  const [classFilter, setClassFilter] = useState<'ALL' | UnitClass>('ALL');
  const [search, setSearch] = useState('');
  const [artVariant, setArtVariant] = useState<'idle' | 'attack' | 'reaction' | 'hyperscaleIdle' | 'hyperscaleAttack' | 'hyperscaleCutin'>('idle');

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
  const selSpriteUrl = selDef ? resolveSpritePath(spriteIndex, selDef.id, artVariant) : null;

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={marketFeed?.state ?? null}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
      />

      <div className="screen-header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
            CODEX GALLERY
          </h1>
          <span className="pill pill-indigo tnum">
            {filtered.length} / {allEntities.length} Entities
          </span>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setScreen('title')}>
          ← Title
        </button>
      </div>

      <div className="codex-layout">
        {/* Left Filter Rail */}
        <aside className="scroll-y" style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search 141 entities..."
            className="input-field"
          />

          <div>
            <div className="rail-section-title" style={{ marginBottom: 4 }}>Faction</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              <button type="button" className={`btn btn-sm ${factionFilter === 'ALL' ? 'btn-active' : ''}`} onClick={() => setFactionFilter('ALL')}>All</button>
              {FACTION_LIST.map((f) => (
                <button key={f} type="button" className={`btn btn-sm ${factionFilter === f ? 'btn-active' : ''}`} onClick={() => setFactionFilter(f)}>
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="rail-section-title" style={{ marginBottom: 4 }}>Category</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {([
                ['ALL', 'All (141)'],
                ['goddess', 'Goddesses (5)'],
                ['signature', 'Signatures (5)'],
                ['executive', 'Executives (10)'],
                ['base', 'Squads (120)'],
                ['token', 'Tokens (1)'],
              ] as Array<[CodexCategory, string]>).map(([k, lbl]) => (
                <button key={k} type="button" className={`btn btn-sm ${categoryFilter === k ? 'btn-active' : ''}`} onClick={() => setCategoryFilter(k)}>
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
              <option value="ALL">All Classes</option>
              <option value="Soldier">Soldier</option>
              <option value="Tank">Tank</option>
              <option value="Long Distance">Long Distance</option>
              <option value="Fast Mover">Fast Mover</option>
              <option value="Damage Dealer">Damage Dealer</option>
              <option value="Death Fodder">Death Fodder</option>
              <option value="Special Forces">Special Forces</option>
              <option value="Siege">Siege</option>
              <option value="Executive">Executive</option>
              <option value="Signature">Signature (2×2)</option>
              <option value="Goddess">Goddess</option>
              <option value="Death Fodder Token">Token</option>
            </select>
          </div>
        </aside>

        {/* Center Gallery Grid */}
        <section className="scroll-y" style={{ paddingRight: 4 }} aria-label="Entity list">
          <div className="codex-grid">
            {filtered.map(({ def }) => {
              const cls: UnitClass = 'class' in def ? def.class : 'Goddess';
              const thumb = resolveSpritePath(spriteIndex, def.id, 'idle');
              const active = selectedId === def.id;
              return (
                <button
                  key={def.id}
                  type="button"
                  className={`codex-card ${active ? 'is-selected' : ''}`}
                  onClick={() => {
                    setSelectedId(def.id);
                    setArtVariant('idle');
                  }}
                >
                  {thumb ? (
                    <img src={thumb} alt={def.name} loading="lazy" />
                  ) : (
                    <UnitSwatch unitClass={cls} size="lg" />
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
          </div>
        </section>

        {/* Right Detail Inspector */}
        {selDef && (
          <aside className="codex-detail scroll-y" data-faction={FACTION_META[selDef.faction].key}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="pill pill-indigo">{selDef.id}</span>
              <span className="pill pill-hype">{selDef.faction} · {selClass}</span>
            </div>

            <div
              className="codex-detail-preview"
              style={{
                background: 'radial-gradient(circle at 50% 70%, var(--fac-glow, rgba(129,140,248,0.2)), transparent 70%), var(--surface-inset)',
              }}
            >
              {selSpriteUrl ? (
                <img
                  src={selSpriteUrl}
                  alt={selDef.name}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                />
              ) : (
                <UnitSwatch unitClass={selClass} size="lg" />
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              <button type="button" className={`btn btn-sm ${artVariant === 'idle' ? 'btn-active' : ''}`} onClick={() => setArtVariant('idle')}>
                Idle
              </button>
              <button type="button" className={`btn btn-sm ${artVariant === 'attack' ? 'btn-active' : ''}`} onClick={() => setArtVariant('attack')}>
                Attack
              </button>
              {!selIsGoddess && (
                <button type="button" className={`btn btn-sm ${artVariant === 'reaction' ? 'btn-active' : ''}`} onClick={() => setArtVariant('reaction')}>
                  Reaction
                </button>
              )}
              {selIsGoddess && (
                <>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleIdle' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleIdle')}>
                    Hyperscale
                  </button>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleAttack' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleAttack')}>
                    HS Attack
                  </button>
                  <button type="button" className={`btn btn-sm ${artVariant === 'hyperscaleCutin' ? 'btn-active' : ''}`} onClick={() => setArtVariant('hyperscaleCutin')}>
                    Cut-In
                  </button>
                </>
              )}
            </div>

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
              <div className="stat-mini-grid tnum">
                <div className="stat-mini-cell"><span className="text-muted">HP</span><strong>{selDef.human_stats.hp}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">ATK</span><strong>{selDef.human_stats.atk}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">DEF</span><strong>{selDef.human_stats.def}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">MOV</span><strong>{selDef.human_stats.mov}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">LDR</span><strong>{selDef.human_stats.leadership}</strong></div>
                <div className="stat-mini-cell"><span className="text-muted">BRV</span><strong>{selDef.human_stats.bravery}</strong></div>
              </div>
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
                  ACTIVE: {selDef.active.name} ({selDef.active.hype_cost}H)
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
        )}
      </div>
    </div>
  );
};
