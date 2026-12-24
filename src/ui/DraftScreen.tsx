/**
 * Nasdaqia Tactics Online v1 — Blind Goddess Pick & Army Draft Screen
 * - 5-card even-wrapping Goddess deck (ZERO orphan 6th slot!)
 * - Interactive Human <-> Hyperscale art toggle per card
 * - Sticky Funding $24 / $48 / $72 budget bar + strict Squad / Exec / Sig / Fodder / Copy caps
 * - Curated faction presets + saved custom armies from localStorage
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  formatMarketDate,
  getGoddessMarketModifier,
  getLimitedTimeBoardByMapId,
  validateDraft,
} from '../core';
import type { Faction, PlayerId, UnitClass } from '../core';
import { useGameStore } from '../state/gameStore';
import { getPresetFor } from '../state/presets';
import {
  MAX_CUSTOM_BUILDS_PER_GODDESS,
  getSavedArmiesForFaction,
  getSavedArmiesForFactionAndTier,
} from '../state/savedArmies';
import { TickerRibbon } from './TickerRibbon';
import {
  FACTION_META,
  UnitSwatch,
  formatCost,
  getBuffTierDisplay,
  formatSignedPct,
  resolveSpritePath,
} from './uiIcons';

const UNIT_CLASSES: readonly UnitClass[] = [
  'Soldier',
  'Tank',
  'Long Distance',
  'Fast Mover',
  'Damage Dealer',
  'Death Fodder',
  'Special Forces',
  'Siege',
  'Executive',
  'Signature',
];

export const DraftScreen: React.FC = () => {
  const {
    data,
    gameState,
    spriteIndex,
    marketFeed,
    matchMode,
    activeRankedMatchMeta,
    hotseatDraftPlayer,
    savedArmies,
    submitBlindGoddessPick,
    submitArmyDraft,
    leaveMatchToTitle,
    isMobile,
    viewerPlayer,
  } = useGameStore();

  const [flippedHyper, setFlippedHyper] = useState<Record<string, boolean>>({});
  const [selectedGoddessId, setSelectedGoddessId] = useState<string | null>(null);
  const [selectedBuildByFaction, setSelectedBuildByFaction] = useState<
    Partial<Record<Faction, string | null>>
  >({});
  const [pendingBuildByPlayer, setPendingBuildByPlayer] = useState<
    Partial<Record<PlayerId, string | null>>
  >({});
  const [blindLoadoutOpen, setBlindLoadoutOpen] = useState(false);
  const [draftSavedOpen, setDraftSavedOpen] = useState(false);

  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [classFilter, setClassFilter] = useState<'ALL' | UnitClass>('ALL');
  const [search, setSearch] = useState('');
  const [mobileTab, setMobileTab] = useState<'catalog' | 'army'>('catalog');

  const draftPlayer =
    matchMode === 'hotseat'
      ? hotseatDraftPlayer
      : matchMode === 'online' || matchMode === 'ranked_online'
        ? viewerPlayer
        : 'p1';
  const draftFaction = gameState?.players[draftPlayer].faction ?? null;
  const draftTier = gameState?.rules.tier ?? null;
  const draftPhase = gameState?.phase ?? null;

  useEffect(() => {
    if (draftPhase === 'GODDESS_PICK') {
      setSelectedGoddessId(null);
      setBlindLoadoutOpen(false);
      return;
    }
    if (draftPhase === 'ARMY_DRAFT' && draftFaction && draftTier) {
      const pendingId = pendingBuildByPlayer[draftPlayer];
      const match = pendingId
        ? savedArmies.find(
            (a) => a.id === pendingId && a.faction === draftFaction && a.tier === draftTier
          )
        : undefined;
      setDraftIds(match ? [...match.unitIds] : [...getPresetFor(draftFaction, draftTier).unitIds]);
      setClassFilter('ALL');
      setSearch('');
      setDraftSavedOpen(false);
    }
  }, [draftPhase, draftPlayer, draftFaction, draftTier]);

  const activeTierCfg = useMemo(() => {
    if (!data || !gameState) return null;
    return data.config.match_tiers[gameState.rules.tier];
  }, [data, gameState]);

  const chosenFaction: Faction = gameState?.players[draftPlayer].faction ?? 'Appla';

  const catalog = useMemo(() => {
    if (!data) return [];
    const base = data.units.units;
    const execs = data.executives.executives;
    const sigs = data.signatures.signatures;
    const combined = [...sigs, ...execs, ...base];
    const q = search.trim().toLowerCase();

    return combined.filter((u) => {
      if (u.faction !== chosenFaction) return false;
      if (classFilter !== 'ALL' && u.class !== classFilter) return false;
      if (q) {
        const hay = `${u.name} ${u.id} ${u.class} ${u.traits.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [chosenFaction, classFilter, data, search]);

  const draftValidation = useMemo(() => {
    if (!data || !gameState) return { ok: false, message: '' };
    return validateDraft(gameState, draftPlayer, draftIds, data);
  }, [data, draftIds, draftPlayer, gameState]);

  const draftCounts = useMemo(() => {
    let spent = 0;
    let squads = 0;
    let execs = 0;
    let sigs = 0;
    let fodder = 0;
    const copyMap = new Map<string, number>();

    if (data) {
      for (const id of draftIds) {
        copyMap.set(id, (copyMap.get(id) ?? 0) + 1);
        const u = data.unitsById[id];
        const ex = data.executivesById[id];
        const sig = data.signaturesById[id];
        if (u) {
          spent += u.cost;
          squads++;
          if (u.class === 'Death Fodder') fodder++;
        } else if (ex) {
          spent += ex.cost;
          execs++;
        } else if (sig) {
          spent += sig.cost;
          sigs++;
        }
      }
    }
    return {
      spent: Math.round(spent * 100) / 100,
      squads,
      execs,
      sigs,
      fodder,
      copyMap,
    };
  }, [data, draftIds]);

  if (!data || !gameState || !activeTierCfg) return null;

  const isGoddessPickPhase = gameState.phase === 'GODDESS_PICK';
  const limitedBoard = getLimitedTimeBoardByMapId(gameState.mapId);
  const activeMapName =
    data.mapIndex.maps.find((m) => m.map_id === gameState.mapId)?.name ??
    limitedBoard?.title ??
    gameState.mapId.replace(/_/g, ' ');

  const addUnit = (id: string) => setDraftIds((prev) => [...prev, id]);
  const removeOneUnit = (id: string) => {
    setDraftIds((prev) => {
      const idx = prev.lastIndexOf(id);
      if (idx === -1) return prev;
      const copy = [...prev];
      copy.splice(idx, 1);
      return copy;
    });
  };

  const applyPreset = () => {
    const preset = getPresetFor(chosenFaction, gameState.rules.tier);
    setDraftIds([...preset.unitIds]);
  };

  // --- Phase 1: Blind Goddess Pick ---
  if (isGoddessPickPhase) {
    return (
      <div className="screen-overlay">
        <TickerRibbon
          marketState={gameState.lockedMarketState}
          isStale={marketFeed?.isStale}
          isFallback={marketFeed?.isFallback}
          fogOfWarActive={gameState.rules.fogOfWarActive}
        />

        <div className="screen-header-bar">
          <div>
            <h1 className="screen-title" style={{ fontSize: '1.15rem' }}>
              BLIND GODDESS PICK{' '}
              <span className={`pill ${draftPlayer === 'p1' ? 'pill-p1' : 'pill-p2'}`} style={{ marginLeft: 6 }}>
                {draftPlayer === 'p1' ? '▲ P1' : '▼ P2'}
              </span>
            </h1>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span>
                {gameState.rules.tier.replace('_', ' ').toUpperCase()} (${activeTierCfg.funding_cap_usd}) · {activeMapName}
              </span>
              {limitedBoard && (
                <span
                  className="pill pill-hype"
                  data-testid={limitedBoard.draftBadgeTestId ?? 'draft-seasonal-badge'}
                >
                  {limitedBoard.shortBadge}
                </span>
              )}
              {matchMode === 'ranked_skirmish' && activeRankedMatchMeta && (
                <span className="pill pill-indigo tnum" data-testid="draft-ranked-skirmish-badge">
                  RANKED SKIRMISH · {activeRankedMatchMeta.playlistName.toUpperCase()} · VS {activeRankedMatchMeta.opponentLabel.toUpperCase()} ({activeRankedMatchMeta.opponentShares.toLocaleString('en-US')})
                </span>
              )}
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={leaveMatchToTitle}>
            ← Back
          </button>
        </div>

        <div className="screen-scroll">
          <div className="goddess-pick-wrap">
            {(() => {
              const isNeutralMode =
                gameState.rules.neutralMarketMode ||
                gameState.lockedMarketState.source === 'neutral_mode';
              return (
                <div className="goddess-market-legend" data-testid="goddess-market-legend">
                  <span className="goddess-market-legend-title">
                    {isNeutralMode
                      ? 'NEUTRAL MARKET MODE · Stock Modifiers Disabled (0/0)'
                      : `LIVE STOCK IMPACT · ${formatMarketDate(gameState.lockedMarketState.market_date)}`}
                  </span>
                  <div className="goddess-market-legend-tiers tnum">
                    <span className="pill pill-bull">≥+3% · +2/+2 +1H</span>
                    <span className="pill pill-bull">≥+0.75% · +1/+1</span>
                    <span className="pill pill-flat">±0.74% · 0/0</span>
                    <span className="pill pill-bear">≤-0.75% · -1/-1</span>
                    <span className="pill pill-bear">≤-3% · -2/-2</span>
                  </div>
                </div>
              );
            })()}
            <div className="goddess-pick-deck">
              {data.goddesses.goddesses.map((g) => {
                const meta = FACTION_META[g.faction];
                const isHyper = Boolean(flippedHyper[g.id]);
                const sprite = resolveSpritePath(
                  spriteIndex,
                  g.id,
                  isHyper ? 'hyperscaleIdle' : 'idle'
                );
                const stats = isHyper ? g.hyperscale_stats : g.human_stats;
                const snap = gameState.lockedMarketState.tickers[meta.key as keyof typeof gameState.lockedMarketState.tickers];
                const buff = getBuffTierDisplay(snap.buff_tier);
                const marketMod = getGoddessMarketModifier(gameState.lockedMarketState, g.faction);
                const deltaTone = marketMod.atk > 0 ? 'bull' : marketMod.atk < 0 ? 'bear' : 'flat';
                const formatDelta = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '+0');
                const effectiveAtk = Math.max(0, stats.atk + marketMod.atk);
                const effectiveDef = Math.max(0, stats.def + marketMod.def);
                const priceStr = snap.close > 0 ? `$${snap.close.toFixed(2)}` : 'NEUTRAL';
                const impactSummary =
                  marketMod.atk > 0
                    ? `+${marketMod.atk} ATK · +${marketMod.def} DEF`
                    : marketMod.atk < 0
                      ? `${marketMod.atk} ATK · ${marketMod.def} DEF`
                      : '0 ATK · 0 DEF';
                const isSelected = selectedGoddessId === g.id;
                const cardTierBuilds = getSavedArmiesForFactionAndTier(
                  savedArmies,
                  g.faction,
                  gameState.rules.tier
                );
                const cardChosenId = selectedBuildByFaction[g.faction] ?? null;
                const cardChosenBuild = cardTierBuilds.find((b) => b.id === cardChosenId) ?? null;

                return (
                  <article
                    key={g.id}
                    className={`goddess-card ${isSelected ? 'is-selected' : ''}`}
                    data-faction={meta.key}
                    onClick={() => {
                      if (selectedGoddessId !== g.id) setBlindLoadoutOpen(false);
                      setSelectedGoddessId(g.id);
                    }}
                  >
                    <div className="goddess-panel-stripe" />
                    <div className="goddess-card-topstrip">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', minWidth: 0 }}>
                        <span className={`pill ${buff.cls} tnum`}>
                          {g.ticker} {buff.arrow} {formatSignedPct(snap.daily_change_pct)}
                        </span>
                        {cardTierBuilds.length > 0 && (
                          <span
                            className="pill pill-indigo goddess-build-pill tnum"
                            data-testid={`goddess-custom-count-${meta.key}`}
                          >
                            {cardTierBuilds.length} Custom
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ minHeight: 24, padding: '0 7px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setFlippedHyper((prev) => ({ ...prev, [g.id]: !prev[g.id] }));
                        }}
                      >
                        {isHyper ? 'Human' : 'Hyper'}
                      </button>
                    </div>
                    <div className="goddess-card-art">
                      {sprite && <img src={sprite} alt={`${g.name} ${isHyper ? 'Hyperscale' : 'Human'}`} />}
                    </div>

                    <div className="goddess-card-body">
                      <div>
                        <div className="font-display" style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--fac-primary-text)' }}>
                          {g.name}
                        </div>
                        <div className="text-muted font-mono" style={{ fontSize: 'var(--type-micro)' }}>
                          {isHyper ? meta.hyperForm : g.archetype}
                        </div>
                      </div>

                      <div
                        className={`goddess-market-strip goddess-market-strip--${deltaTone}`}
                        data-testid={`goddess-market-impact-${meta.key}`}
                        title={`${g.ticker} ${priceStr} (${formatSignedPct(snap.daily_change_pct)} today, 5D ${formatSignedPct(snap.trend_5d_pct)}) — ${buff.label}: ${impactSummary}${marketMod.startingHype > 0 ? ' (+1 Starting Hype on Turn 1)' : ''}`}
                      >
                        <div className="goddess-market-strip-row">
                          <span className="goddess-market-price tnum">{priceStr}</span>
                          <span className="goddess-market-tier">{buff.label}</span>
                        </div>
                        <div className="goddess-market-strip-row">
                          <span className="goddess-market-effect tnum">
                            {impactSummary}
                            {marketMod.atk !== 0 ? ` → ${effectiveAtk}/${effectiveDef}` : ''}
                          </span>
                          {marketMod.startingHype > 0 && (
                            <span className="goddess-market-hype-chip tnum">+1H START</span>
                          )}
                        </div>
                      </div>

                      <div className="stat-mini-grid stat-mini-grid--goddess tnum">
                        <div className="stat-mini-cell"><span className="text-muted">HP</span><strong>{stats.hp}</strong></div>
                        <div className="stat-mini-cell"><span className="text-muted">MOV</span><strong>{stats.mov}</strong></div>
                        <div
                          className={`stat-mini-cell stat-mini-cell--market is-${deltaTone}`}
                          data-testid={`goddess-stat-atk-${meta.key}`}
                          title={`Base ${stats.atk} ${formatDelta(marketMod.atk)} (${g.ticker} ${buff.label}) = ${effectiveAtk} effective ATK`}
                        >
                          <span className="text-muted">ATK</span>
                          <span className="stat-val-with-delta">
                            <strong>{stats.atk}</strong>
                            <span className={`stat-delta stat-delta--${deltaTone}`}>{formatDelta(marketMod.atk)}</span>
                          </span>
                        </div>
                        <div
                          className={`stat-mini-cell stat-mini-cell--market is-${deltaTone}`}
                          data-testid={`goddess-stat-def-${meta.key}`}
                          title={`Base ${stats.def} ${formatDelta(marketMod.def)} (${g.ticker} ${buff.label}) = ${effectiveDef} effective DEF`}
                        >
                          <span className="text-muted">DEF</span>
                          <span className="stat-val-with-delta">
                            <strong>{stats.def}</strong>
                            <span className={`stat-delta stat-delta--${deltaTone}`}>{formatDelta(marketMod.def)}</span>
                          </span>
                        </div>
                        <div className="stat-mini-cell"><span className="text-muted">LDR</span><strong>{stats.leadership}</strong></div>
                        <div className="stat-mini-cell"><span className="text-muted">BRV</span><strong>{stats.bravery}</strong></div>
                      </div>

                      <div
                        className="goddess-passive-clamp"
                        title={g.passive.description}
                        style={{ fontSize: 'var(--type-micro)', color: 'var(--text-secondary)', lineHeight: 1.3 }}
                      >
                        <strong className="text-hype">{g.passive.name}:</strong>{' '}
                        {g.passive.description}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 'auto' }}>
                        {g.active_skills.map((s) => (
                          <div
                            key={s.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              fontSize: 'var(--type-micro)',
                              padding: '2px 5px',
                              borderRadius: 3,
                              background: 'var(--surface-inset)',
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {s.name}
                            </span>
                            <span className="font-mono text-hype tnum">
                              {s.hype_cost}H/{s.hyperscale_hype_cost}H
                            </span>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        className={`btn ${isSelected ? 'btn-hype' : 'btn-primary'} btn-touch`}
                        style={{ width: '100%', marginTop: 4 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedGoddessId(g.id);
                          setPendingBuildByPlayer((prev) => ({
                            ...prev,
                            [draftPlayer]: cardChosenBuild?.id ?? null,
                          }));
                          setDraftIds(
                            cardChosenBuild
                              ? [...cardChosenBuild.unitIds]
                              : [...getPresetFor(g.faction, gameState.rules.tier).unitIds]
                          );
                          submitBlindGoddessPick(g.id, draftPlayer);
                        }}
                      >
                        Lock {g.name}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {selectedGoddessId && (() => {
              const selGoddess = data.goddessesById[selectedGoddessId];
              if (!selGoddess) return null;
              const tierBuilds = getSavedArmiesForFactionAndTier(
                savedArmies,
                selGoddess.faction,
                gameState.rules.tier
              );
              const allFactionBuilds = getSavedArmiesForFaction(savedArmies, selGoddess.faction);
              const otherTierCount = Math.max(0, allFactionBuilds.length - tierBuilds.length);
              const chosenBuildId = selectedBuildByFaction[selGoddess.faction] ?? null;
              const chosenBuild = tierBuilds.find((b) => b.id === chosenBuildId) ?? null;
              const facKey = FACTION_META[selGoddess.faction].key;

              const computeBuildCost = (ids: string[]) => {
                let sum = 0;
                for (const id of ids) {
                  const def =
                    data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
                  if (def) sum += def.cost;
                }
                return Math.round(sum * 100) / 100;
              };

              return (
                <div className="blind-loadout-wrap" data-faction={facKey}>
                  <div className="blind-loadout-bar">
                    <button
                      type="button"
                      className={`btn btn-sm btn-touch ${blindLoadoutOpen ? 'btn-active' : ''}`}
                      data-testid="blind-pick-loadout-toggle"
                      aria-expanded={blindLoadoutOpen}
                      onClick={() => setBlindLoadoutOpen((v) => !v)}
                    >
                      Loadout: {chosenBuild ? chosenBuild.name : 'Standard Preset'} ({tierBuilds.length}/{MAX_CUSTOM_BUILDS_PER_GODDESS}) {blindLoadoutOpen ? '▴' : '▾'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-cta btn-lg"
                      data-testid="confirm-blind-pick-btn"
                      onClick={() => {
                        setPendingBuildByPlayer((prev) => ({
                          ...prev,
                          [draftPlayer]: chosenBuild?.id ?? null,
                        }));
                        setDraftIds(
                          chosenBuild
                            ? [...chosenBuild.unitIds]
                            : [...getPresetFor(selGoddess.faction, gameState.rules.tier).unitIds]
                        );
                        submitBlindGoddessPick(selGoddess.id, draftPlayer);
                      }}
                    >
                      Confirm Blind Pick
                    </button>
                  </div>

                  {blindLoadoutOpen && (
                    <div className="blind-loadout-drawer" data-testid="blind-pick-loadout-drawer">
                      <button
                        type="button"
                        className={`blind-loadout-option ${!chosenBuild ? 'is-active' : ''}`}
                        data-testid="blind-loadout-preset"
                        onClick={() => {
                          setSelectedBuildByFaction((prev) => ({
                            ...prev,
                            [selGoddess.faction]: null,
                          }));
                          setBlindLoadoutOpen(false);
                        }}
                      >
                        <strong>Standard {selGoddess.faction} Preset</strong>
                        <span className="font-mono text-muted tnum">
                          {gameState.rules.tier.replace('_', ' ').toUpperCase()}
                        </span>
                      </button>
                      {tierBuilds.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          className={`blind-loadout-option ${chosenBuild?.id === b.id ? 'is-active' : ''}`}
                          data-testid={`blind-loadout-build-${b.id}`}
                          onClick={() => {
                            setSelectedBuildByFaction((prev) => ({
                              ...prev,
                              [selGoddess.faction]: b.id,
                            }));
                            setBlindLoadoutOpen(false);
                          }}
                        >
                          <strong>{b.name}</strong>
                          <span className="font-mono text-hype tnum">
                            {b.unitIds.length} units · {formatCost(computeBuildCost(b.unitIds))}
                          </span>
                        </button>
                      ))}
                      {tierBuilds.length === 0 && (
                        <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)', padding: '2px 4px' }}>
                          {otherTierCount > 0
                            ? `${otherTierCount} saved ${selGoddess.faction} build${otherTierCount === 1 ? ' is' : 's are'} for a different tier. Save up to ${MAX_CUSTOM_BUILDS_PER_GODDESS} builds per Goddess in Army Builder.`
                            : `No saved ${selGoddess.faction} builds for this tier yet. Save up to ${MAX_CUSTOM_BUILDS_PER_GODDESS} in Army Builder.`}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </div>
    );
  }

  // --- Phase 2: Army Draft ---
  const capPct = Math.min(100, (draftCounts.spent / activeTierCfg.funding_cap_usd) * 100);
  const isOverBudget = draftCounts.spent > activeTierCfg.funding_cap_usd;

  const rosterView = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, flex: 1 }}>
      {/* Filters */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search unit, trait, ID..."
          className="input-field"
          style={{ maxWidth: 200, minHeight: 32 }}
        />
        <span className="pill pill-indigo">{chosenFaction}</span>
        <button type="button" className="btn btn-sm" onClick={applyPreset}>
          Load {chosenFaction} Preset
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraftIds([])}>
          Clear
        </button>
      </div>

      {/* Class Filter Chips */}
      <div className="draft-class-chips">
        <button
          type="button"
          className={`btn btn-sm ${classFilter === 'ALL' ? 'btn-active' : ''}`}
          onClick={() => setClassFilter('ALL')}
        >
          All
        </button>
        {UNIT_CLASSES.map((c) => (
          <button
            key={c}
            type="button"
            className={`btn btn-sm ${classFilter === c ? 'btn-active' : ''}`}
            onClick={() => setClassFilter(c)}
          >
            <UnitSwatch unitClass={c} size="sm" />
            <span>{c}</span>
          </button>
        ))}
      </div>

      {/* Roster Grid */}
      <div className="scroll-y" style={{ flex: 1, minHeight: 0, paddingRight: 4 }}>
        <div className="draft-roster-grid">
          {catalog.map((u) => {
            const sprite = resolveSpritePath(spriteIndex, u.id, 'idle');
            const count = draftCounts.copyMap.get(u.id) ?? 0;
            const maxCopies = u.class === 'Executive' || u.class === 'Signature' ? 1 : 3;
            const isExecLocked = u.class === 'Executive' && activeTierCfg.max_executives === 0;
            const isSigLocked = u.class === 'Signature' && activeTierCfg.max_signatures === 0;
            const isExecFull =
              u.class === 'Executive' &&
              activeTierCfg.max_executives > 0 &&
              draftCounts.execs >= activeTierCfg.max_executives;
            const isSigFull =
              u.class === 'Signature' &&
              activeTierCfg.max_signatures > 0 &&
              draftCounts.sigs >= activeTierCfg.max_signatures;
            const isFodderFull =
              u.class === 'Death Fodder' && draftCounts.fodder >= 4;
            const isSquadsFull = draftIds.length >= activeTierCfg.max_squads;
            const isMaxCopy = count >= maxCopies;
            const overBudgetNext = draftCounts.spent + u.cost > activeTierCfg.funding_cap_usd + 0.001;
            const locked = isExecLocked || isSigLocked;

            let disabledReason = '';
            if (isExecLocked) disabledReason = `Executives are locked in ${gameState.rules.tier.replace('_', ' ')} tier (0 max).`;
            else if (isSigLocked) disabledReason = `2×2 Signatures are locked in ${gameState.rules.tier.replace('_', ' ')} tier (0 max).`;
            else if (isMaxCopy) disabledReason = `Copy cap reached (${count}/${maxCopies}).`;
            else if (isExecFull) disabledReason = `Executive cap reached (${draftCounts.execs}/${activeTierCfg.max_executives}).`;
            else if (isSigFull) disabledReason = `Signature 2×2 cap reached (${draftCounts.sigs}/${activeTierCfg.max_signatures}).`;
            else if (isFodderFull) disabledReason = `Death Fodder cap reached (${draftCounts.fodder}/4).`;
            else if (isSquadsFull) disabledReason = `Squad slot cap reached (${draftCounts.squads}/${activeTierCfg.max_squads}).`;

            const addDisabled = locked || isMaxCopy;
            const addTitle = disabledReason
              ? disabledReason
              : overBudgetNext
                ? `Adding ${u.name} (${formatCost(u.cost)}) exceeds ${formatCost(activeTierCfg.funding_cap_usd)} budget.`
                : `Add ${u.name} (${formatCost(u.cost)})`;

            const facKey = FACTION_META[u.faction].key;

            return (
              <div
                key={u.id}
                data-faction={facKey}
                className={`draft-unit-card ${count > 0 ? 'is-picked' : ''}`}
                style={{ opacity: locked ? 0.56 : 1 }}
                title={disabledReason || undefined}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div className="draft-unit-thumb">
                    {sprite ? (
                      <img src={sprite} alt={u.name} loading="lazy" />
                    ) : (
                      <UnitSwatch unitClass={u.class} />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <strong className="font-display" style={{ fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {u.name}
                      </strong>
                      <span className={`pill tnum ${overBudgetNext && !addDisabled ? 'pill-warn' : 'pill-hype'}`}>
                        {formatCost(u.cost)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--type-micro)', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                      <UnitSwatch unitClass={u.class} size="sm" />
                      <span>{u.class}</span>
                      {'footprint' in u && u.footprint === '2x2' && (
                        <span className="pill pill-indigo">2×2</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="font-mono tnum" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 'var(--type-micro)', color: 'var(--text-secondary)' }}>
                  <span>HP {'hp' in u ? u.hp : 0}</span>
                  <span>ATK {'atk' in u ? u.atk : 0}</span>
                  <span>DEF {'def' in u ? u.def : 0}</span>
                  <span>MOV {'mov' in u ? u.mov : 0}</span>
                  <span>RNG {u.range}</span>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', gap: 6 }}>
                  <span className={`font-mono tnum ${locked || isMaxCopy ? 'text-warn' : 'text-muted'}`} style={{ fontSize: 'var(--type-micro)' }}>
                    {locked
                      ? 'Tier Locked'
                      : isMaxCopy
                        ? `Copy ${count}/${maxCopies} (MAX)`
                        : isExecFull || isSigFull || isFodderFull || isSquadsFull
                          ? `Cap Full (${count}/${maxCopies})`
                          : `Copy ${count}/${maxCopies}`}
                  </span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {count > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-touch"
                        onClick={() => removeOneUnit(u.id)}
                        aria-label={`Remove ${u.name}`}
                        title={`Remove one ${u.name}`}
                      >
                        −
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-primary btn-touch"
                      disabled={addDisabled}
                      title={addTitle}
                      onClick={() => addUnit(u.id)}
                      aria-label={`Add ${u.name}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {catalog.length === 0 && (
            <div className="text-muted" style={{ padding: 18, gridColumn: '1 / -1', textAlign: 'center', fontSize: 'var(--type-ui)' }}>
              No units match your search or class filter.
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const factionSavedArmies = getSavedArmiesForFactionAndTier(
    savedArmies,
    chosenFaction,
    gameState.rules.tier
  );
  const lockDisabledReason = draftIds.length === 0
    ? 'Add at least 1 unit or load a faction preset.'
    : !draftValidation.ok
      ? draftValidation.message
      : undefined;

  const cartView = (
    <div className="draft-cart">
      <div className="drawer-header" style={{ padding: '8px 12px' }}>
        <span className="font-display" style={{ fontSize: '0.92rem', fontWeight: 700 }}>
          MY ARMY ({draftIds.length})
        </span>
        <span className={`font-mono tnum ${isOverBudget ? 'text-bear' : 'text-hype'}`} style={{ fontSize: 'var(--type-micro)' }}>
          {formatCost(draftCounts.spent)} / {formatCost(activeTierCfg.funding_cap_usd)}
        </span>
      </div>

      {/* Collapsible Saved Custom Builds for Chosen Goddess & Tier */}
      {factionSavedArmies.length > 0 && (
        <div style={{ borderBottom: '1px solid var(--border-hairline)' }}>
          <button
            type="button"
            className="builder-collapsible-toggle"
            style={{ padding: '7px 10px' }}
            data-testid="draft-custom-builds-toggle"
            aria-expanded={draftSavedOpen}
            onClick={() => setDraftSavedOpen((v) => !v)}
          >
            <span>{chosenFaction} Custom Builds ({factionSavedArmies.length}/{MAX_CUSTOM_BUILDS_PER_GODDESS})</span>
            <span>{draftSavedOpen ? '▴' : '▾'}</span>
          </button>
          {draftSavedOpen && (
            <div style={{ padding: '0 10px 8px', display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {factionSavedArmies.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="btn btn-sm"
                  data-faction={FACTION_META[a.faction].key}
                  style={{ borderLeft: '3px solid var(--fac-primary, var(--accent-primary))' }}
                  onClick={() => {
                    setDraftIds([...a.unitIds]);
                    setDraftSavedOpen(false);
                  }}
                  title={`Load ${a.name} (${a.faction} · ${a.unitIds.length} entries)`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="scroll-y" style={{ flex: 1, minHeight: 0, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {draftIds.length === 0 && (
          <div className="text-muted" style={{ fontSize: 'var(--type-micro)', padding: 12, textAlign: 'center' }}>
            Pick units from the catalog or click <strong>Load {chosenFaction} Preset</strong>!
          </div>
        )}
        {Array.from(draftCounts.copyMap.entries()).map(([id, cnt]) => {
          const def = data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
          if (!def) return null;
          const maxCopies = data.executivesById[id] || data.signaturesById[id] ? 1 : 3;
          return (
            <div
              key={id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 7px',
                background: 'var(--surface-inset)',
                borderRadius: 'var(--radius-xs)',
                fontSize: 'var(--type-micro)',
                border: cnt > maxCopies ? '1px solid var(--border-danger)' : '1px solid var(--border-hairline)',
              }}
            >
              <UnitSwatch unitClass={def.class} size="sm" />
              <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {def.name}
              </span>
              <span className="font-mono text-hype tnum">{formatCost(def.cost * cnt)}</span>
              <span className={`pill tnum ${cnt > maxCopies ? 'pill-danger' : 'pill-flat'}`}>
                {cnt}/{maxCopies}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 24, padding: '0 6px' }}
                onClick={() => removeOneUnit(id)}
                aria-label={`Remove one ${def.name}`}
              >
                −
              </button>
            </div>
          );
        })}
      </div>

      <div style={{ padding: 10, borderTop: '1px solid var(--border-hairline)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {!draftValidation.ok && (
          <div className="pill pill-danger" style={{ whiteSpace: 'normal', padding: '4px 8px' }}>
            {draftValidation.message}
          </div>
        )}
        <button
          type="button"
          className="btn btn-cta btn-touch"
          disabled={!draftValidation.ok || draftIds.length === 0}
          title={lockDisabledReason}
          onClick={() => {
            submitArmyDraft(draftIds, draftPlayer);
          }}
        >
          Lock Army &amp; Deploy
        </button>
      </div>
    </div>
  );

  const maxCopyUsed = Array.from(draftCounts.copyMap.values()).reduce((m, n) => Math.max(m, n), 0);

  return (
    <div className="screen-overlay">
      <TickerRibbon
        marketState={gameState.lockedMarketState}
        isStale={marketFeed?.isStale}
        isFallback={marketFeed?.isFallback}
        fogOfWarActive={gameState.rules.fogOfWarActive}
      />

      <div className="screen-header-bar">
        <div>
          <h1 className="screen-title" style={{ fontSize: '1.1rem' }}>
            ARMY DRAFT — {chosenFaction}{' '}
            <span className={`pill ${draftPlayer === 'p1' ? 'pill-p1' : 'pill-p2'}`} style={{ marginLeft: 6 }}>
              {draftPlayer === 'p1' ? '▲ P1' : '▼ P2'}
            </span>
          </h1>
          <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <span>
              {gameState.rules.tier.replace('_', ' ').toUpperCase()} (${activeTierCfg.funding_cap_usd}) · {activeMapName}
            </span>
            {limitedBoard && (
              <span
                className="pill pill-hype"
                data-testid={limitedBoard.draftBadgeTestId ?? 'draft-seasonal-badge'}
              >
                {limitedBoard.shortBadge}
              </span>
            )}
            {matchMode === 'ranked_skirmish' && activeRankedMatchMeta && (
              <span className="pill pill-indigo tnum" data-testid="draft-ranked-skirmish-badge">
                RANKED SKIRMISH · {activeRankedMatchMeta.playlistName.toUpperCase()} · VS {activeRankedMatchMeta.opponentLabel.toUpperCase()} ({activeRankedMatchMeta.opponentShares.toLocaleString('en-US')})
              </span>
            )}
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-touch" onClick={leaveMatchToTitle}>
          ← Exit
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12, overflow: 'hidden' }}>
        <div className="draft-shell" style={{ margin: '0 auto' }}>
          {/* Sticky Budget Bar */}
          <div className="budget-bar tnum">
            <span className="pill pill-indigo">{gameState.rules.tier.replace('_', ' ').toUpperCase()}</span>
            <strong className={isOverBudget ? 'text-bear' : 'text-hype'}>
              {formatCost(draftCounts.spent)} / {formatCost(activeTierCfg.funding_cap_usd)}
            </strong>
            <div className="budget-gauge-track">
              <div className={`budget-gauge-fill ${isOverBudget ? 'is-over' : ''}`} style={{ width: `${capPct}%` }} />
            </div>
            <span className={`pill ${draftIds.length > activeTierCfg.max_squads ? 'pill-danger' : 'pill-flat'}`}>
              Squads {draftIds.length}/{activeTierCfg.max_squads}
            </span>
            <span
              className={`pill ${
                draftCounts.execs > activeTierCfg.max_executives
                  ? 'pill-danger'
                  : activeTierCfg.max_executives === 0
                    ? 'pill-flat'
                    : 'pill-hype'
              }`}
            >
              Exec {draftCounts.execs}/{activeTierCfg.max_executives}
            </span>
            <span
              className={`pill ${
                draftCounts.sigs > activeTierCfg.max_signatures
                  ? 'pill-danger'
                  : activeTierCfg.max_signatures === 0
                    ? 'pill-flat'
                    : 'pill-indigo'
              }`}
            >
              Sig 2×2 {draftCounts.sigs}/{activeTierCfg.max_signatures}
            </span>
            <span className={`pill ${maxCopyUsed > 3 ? 'pill-danger' : 'pill-flat'}`}>
              Copy {Math.min(maxCopyUsed, 9)}/3
            </span>
            <span className={`pill ${draftCounts.fodder > 4 ? 'pill-danger' : 'pill-flat'}`}>
              Fodder {draftCounts.fodder}/4
            </span>
          </div>

          {isMobile && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-touch ${mobileTab === 'catalog' ? 'btn-active' : ''}`}
                onClick={() => setMobileTab('catalog')}
              >
                Catalog ({catalog.length})
              </button>
              <button
                type="button"
                className={`btn btn-touch ${mobileTab === 'army' ? 'btn-active' : ''}`}
                onClick={() => setMobileTab('army')}
              >
                My Army ({draftIds.length})
              </button>
            </div>
          )}

          {isMobile ? (
            mobileTab === 'catalog' ? rosterView : cartView
          ) : (
            <div className="draft-split">
              {rosterView}
              {cartView}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
