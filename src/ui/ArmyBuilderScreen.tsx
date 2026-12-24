/**
 * Nasdaqia Tactics Online v1 — Army Builder Screen
 * Persistent `localStorage` custom rosters (up to 20), curated faction presets for all 5 Goddesses
 * across Small/Medium/Large tiers, cost curve, class distribution, synergy checklist, and
 * Base64url share-code import/export.
 */

import React, { useMemo, useRef, useState } from 'react';
import { FACTION_LIST } from '../core';
import type { ExecutiveDef, Faction, MatchTierId, SignatureDef, UnitDef } from '../core';
import { useGameStore } from '../state/gameStore';
import { ARMY_PRESETS, getPresetsByFaction } from '../state/presets';
import {
  MAX_CUSTOM_BUILDS_PER_GODDESS,
  analyzeArmyRoster,
  decodeArmyCode,
  deleteSavedArmy,
  encodeArmyCode,
  getSavedArmiesForFaction,
  saveCustomGoddessBuild,
} from '../state/savedArmies';
import { TickerRibbon } from './TickerRibbon';
import { FACTION_META, UnitSwatch, formatCost, resolveSpritePath } from './uiIcons';
import { useDialogA11y } from './useDialogA11y';

type InspectableUnitDef = UnitDef | ExecutiveDef | SignatureDef;
type InspectPose = 'idle' | 'attack' | 'reaction';

function formatActiveTiming(timing: string | undefined): string | null {
  if (!timing) return null;
  if (timing === 'start_of_turn' || timing === 'start_of_turn_only') return 'Start of turn only';
  if (timing === 'any_time_on_owner_turn') return 'Any time on your turn';
  if (timing === 'triggers_next_enemy_turn') return 'Triggers on next enemy turn';
  return timing.replace(/_/g, ' ');
}

export const ArmyBuilderScreen: React.FC = () => {
  const {
    data,
    spriteIndex,
    marketFeed,
    isMobile,
    viewportSize,
    setScreen,
    pushToast,
    savedArmies,
    refreshSavedArmies,
    syncSavedArmiesNow,
  } = useGameStore();
  const [faction, setFaction] = useState<Faction>('Appla');
  const [tier, setTier] = useState<MatchTierId>('medium_ranked');
  const [rosterName, setRosterName] = useState('My Custom Deck');
  const [unitIds, setUnitIds] = useState<string[]>(() => [...ARMY_PRESETS[5].unitIds]);
  const [editingBuildId, setEditingBuildId] = useState<string | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [allSavedOpen, setAllSavedOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [inspectedUnitId, setInspectedUnitId] = useState<string | null>(null);
  const [inspectPose, setInspectPose] = useState<InspectPose>('idle');
  const inspectorModalRef = useRef<HTMLDivElement>(null);

  const useModalInspector = isMobile || viewportSize.w < 1024 || viewportSize.h < 540;

  useDialogA11y({
    open: Boolean(useModalInspector && inspectedUnitId !== null),
    onClose: () => setInspectedUnitId(null),
    containerRef: inspectorModalRef,
  });

  const analytics = useMemo(
    () => (data ? analyzeArmyRoster(unitIds, data) : null),
    [data, unitIds]
  );

  const catalog = useMemo<InspectableUnitDef[]>(() => {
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

  const inspectedUnit = useMemo<InspectableUnitDef | null>(() => {
    if (!data || !inspectedUnitId) return null;
    return (
      data.unitsById[inspectedUnitId] ??
      data.executivesById[inspectedUnitId] ??
      data.signaturesById[inspectedUnitId] ??
      null
    );
  }, [data, inspectedUnitId]);

  if (!data || !analytics) return null;

  const tierCfg = data.config.match_tiers[tier];

  const maxBucket = Math.max(1, ...analytics.costBuckets);
  const isOverBudget = analytics.totalCost > tierCfg.funding_cap_usd;
  const capPct = Math.min(100, (analytics.totalCost / Math.max(1, tierCfg.funding_cap_usd)) * 100);

  const inspectUnit = (id: string) => {
    setInspectedUnitId(id);
    setInspectPose('idle');
  };

  const addUnitById = (id: string) => {
    setUnitIds((prev) => [...prev, id]);
  };

  const removeOneUnitById = (id: string) => {
    setUnitIds((prev) => {
      const idx = prev.lastIndexOf(id);
      if (idx === -1) return prev;
      const next = [...prev];
      next.splice(idx, 1);
      return next;
    });
  };

  const getUnitAvailability = (u: InspectableUnitDef) => {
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
    return { cnt, maxCopies, isExecLocked, isSigLocked, isMaxCopy, locked, addTitle };
  };

  const renderInspectorContent = (u: InspectableUnitDef) => {
    const { cnt, maxCopies, isMaxCopy, locked, addTitle } = getUnitAvailability(u);
    const sprite = resolveSpritePath(spriteIndex, u.id, inspectPose);
    const subtitle = 'parody_role' in u ? u.parody_role : 'role_type' in u ? u.role_type : null;
    const hitBonusPct = 'hit_bonus_pct' in u && u.hit_bonus_pct > 0 ? Math.round(u.hit_bonus_pct * 100) : 0;
    const nextTotal = analytics.totalCost + u.cost;
    const nextOverBudget = nextTotal > tierCfg.funding_cap_usd;
    const activeTimingLabel = u.active ? formatActiveTiming(u.active.timing) : null;

    return (
      <div
        className="builder-inspector-card"
        data-testid="army-builder-inspector"
        data-faction={FACTION_META[u.faction].key}
      >
        <div className="builder-inspector-head">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', minWidth: 0 }}>
            <span className="pill pill-indigo">{u.id}</span>
            <span className="pill pill-hype">
              {u.faction} · {u.class}
            </span>
            {'tier' in u ? (
              <span className="pill pill-flat">{u.tier}</span>
            ) : u.footprint === '2x2' ? (
              <span className="pill pill-indigo">2×2 Massive</span>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ minWidth: 28, minHeight: 28, padding: '0 6px' }}
            aria-label="Close unit inspector"
            data-testid="army-builder-inspector-close"
            onClick={() => setInspectedUnitId(null)}
          >
            ×
          </button>
        </div>

        <div className="builder-inspector-preview">
          {sprite ? (
            <img src={sprite} alt={`${u.name} ${inspectPose}`} />
          ) : (
            <UnitSwatch unitClass={u.class} size="lg" showGlyph />
          )}
          <div className="builder-inspector-poses">
            {(['idle', 'attack', 'reaction'] as InspectPose[]).map((pose) => (
              <button
                key={pose}
                type="button"
                className={`btn btn-sm ${inspectPose === pose ? 'btn-active' : ''}`}
                style={{ minHeight: 24, padding: '0 7px', fontSize: 'var(--type-micro)' }}
                onClick={() => setInspectPose(pose)}
              >
                {pose === 'idle' ? 'Idle' : pose === 'attack' ? 'Attack' : 'Reaction'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <h3 className="font-display" style={{ margin: 0, fontSize: '1.12rem', lineHeight: 1.2 }}>
            {u.name}
          </h3>
          {subtitle && (
            <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)', marginTop: 2 }}>
              {subtitle}
            </div>
          )}
          <div className="font-mono text-muted tnum" style={{ fontSize: 'var(--type-micro)', marginTop: 2 }}>
            Footprint {u.footprint} · {u.models} {u.models === 1 ? 'model' : 'models'}
            {hitBonusPct > 0 ? ` · +${hitBonusPct}% Hit` : ''}
          </div>
        </div>

        <div className="stat-mini-grid tnum" data-testid="inspector-base-stats">
          <div className="stat-mini-cell">
            <span className="text-muted">HP</span>
            <strong>{u.hp}</strong>
          </div>
          <div className="stat-mini-cell">
            <span className="text-muted">ATK</span>
            <strong>{u.atk}</strong>
          </div>
          <div className="stat-mini-cell">
            <span className="text-muted">DEF</span>
            <strong>{u.def}</strong>
          </div>
          <div className="stat-mini-cell">
            <span className="text-muted">MOV</span>
            <strong>{u.mov}</strong>
          </div>
          <div className="stat-mini-cell">
            <span className="text-muted">RNG</span>
            <strong>{u.range}</strong>
          </div>
          <div className="stat-mini-cell">
            <span className="text-muted">COST</span>
            <strong>{formatCost(u.cost)}</strong>
          </div>
        </div>

        <div data-testid="inspector-traits">
          <div className="rail-section-title" style={{ marginBottom: 4 }}>
            Traits
          </div>
          {u.traits.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {u.traits.map((tr, i) => (
                <span key={i} className="pill pill-flat">
                  {tr}
                </span>
              ))}
            </div>
          ) : (
            <div className="text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              No special traits
            </div>
          )}
        </div>

        <div data-testid="inspector-passive">
          {u.passive ? (
            <div className="builder-ability-box">
              <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)', fontWeight: 700, marginBottom: 3 }}>
                PASSIVE{u.passive.name ? `: ${u.passive.name}` : ''}
              </div>
              <div className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.42 }}>
                {u.passive.description}
              </div>
            </div>
          ) : (
            <div className="builder-ability-empty">Passive: None</div>
          )}
        </div>

        <div data-testid="inspector-active">
          {u.active ? (
            <div className="builder-ability-box builder-ability-box--active">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 3 }}>
                <span className="font-mono text-primary" style={{ fontSize: 'var(--type-micro)', fontWeight: 700 }}>
                  ACTIVE: {u.active.name.replace(/\s*\(\d+H\)\s*$/i, '')}
                </span>
                <span className="pill pill-hype tnum">{u.active.hype_cost}H</span>
              </div>
              {(activeTimingLabel || u.active.disabled_during_closing_bell) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
                  {activeTimingLabel && <span className="pill pill-flat">{activeTimingLabel}</span>}
                  {u.active.disabled_during_closing_bell && (
                    <span className="pill pill-warn">Disabled during Closing Bell</span>
                  )}
                </div>
              )}
              <div className="text-secondary" style={{ fontSize: 'var(--type-micro)', lineHeight: 1.42 }}>
                {u.active.description}
              </div>
            </div>
          ) : (
            <div className="builder-ability-empty">Active: None</div>
          )}
        </div>

        <div className="builder-inspector-footer">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 'var(--type-micro)' }}>
            <span className={`font-mono tnum ${locked || isMaxCopy ? 'text-warn' : 'text-muted'}`}>
              {locked ? 'Tier Locked' : `Copy ${cnt}/${maxCopies}`}
            </span>
            <span className={`font-mono tnum ${nextOverBudget && !locked && !isMaxCopy ? 'text-bear' : 'text-muted'}`}>
              After add: {formatCost(nextTotal)} / {formatCost(tierCfg.funding_cap_usd)}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary btn-touch"
              style={{ flex: 1 }}
              disabled={locked || isMaxCopy}
              title={addTitle}
              data-testid="army-builder-inspector-add-btn"
              onClick={() => addUnitById(u.id)}
            >
              + Add to Army ({formatCost(u.cost)})
            </button>
            {cnt > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-touch"
                data-testid="army-builder-inspector-remove-btn"
                onClick={() => removeOneUnitById(u.id)}
              >
                − Remove 1
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const factionBuilds = getSavedArmiesForFaction(savedArmies, faction);
  const isEditingExisting = Boolean(
    editingBuildId && factionBuilds.some((b) => b.id === editingBuildId)
  );
  const isFactionSlotsFull = factionBuilds.length >= MAX_CUSTOM_BUILDS_PER_GODDESS;
  const saveDisabled = unitIds.length === 0 || (!isEditingExisting && isFactionSlotsFull);
  const synergyOkCount = analytics.synergies.filter((s) => s.ok).length;

  const handleSave = (saveAsNew = false) => {
    const cleanName = rosterName.trim() || `${faction} Custom`;
    const res = saveCustomGoddessBuild({
      id: !saveAsNew && isEditingExisting ? editingBuildId! : undefined,
      name: cleanName,
      faction,
      tier,
      unitIds,
    });
    if (!res.ok) {
      pushToast(res.error ?? 'Could not save custom build.', 'error');
      return;
    }
    setEditingBuildId(res.saved?.id ?? null);
    refreshSavedArmies();
    void syncSavedArmiesNow();
    pushToast(
      `${!saveAsNew && isEditingExisting ? 'Updated' : 'Saved'} "${cleanName}" (${formatCost(analytics.totalCost)})`,
      'bull'
    );
  };

  const handleDeleteBuild = (id: string) => {
    deleteSavedArmy(id);
    if (editingBuildId === id) setEditingBuildId(null);
    refreshSavedArmies();
    void syncSavedArmiesNow();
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
    const validIds = decoded.unitIds.filter((id) => {
      const def = data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
      return Boolean(def && def.faction === decoded.faction);
    });
    setRosterName(decoded.name);
    setFaction(decoded.faction);
    setTier(decoded.tier);
    setUnitIds(validIds);
    setEditingBuildId(null);
    setInspectedUnitId(null);
    setInspectPose('idle');
    const stripped = decoded.unitIds.length - validIds.length;
    pushToast(
      stripped > 0
        ? `Imported "${decoded.name}" (removed ${stripped} invalid/off-faction entries).`
        : `Imported "${decoded.name}"! Click Save Build to store it.`,
      'bull'
    );
  };

  const switchFactionAndPreset = (nextFaction: Faction) => {
    if (nextFaction === faction) return;
    setFaction(nextFaction);
    setEditingBuildId(null);
    setInspectedUnitId(null);
    setInspectPose('idle');
    const matchingPreset = getPresetsByFaction(nextFaction).find((p) => p.tier === tier);
    if (matchingPreset) {
      setRosterName(matchingPreset.name);
      setUnitIds([...matchingPreset.unitIds]);
    } else {
      setRosterName(`${nextFaction} Custom`);
      setUnitIds([]);
    }
  };

  const emptySlotCount = Math.max(0, MAX_CUSTOM_BUILDS_PER_GODDESS - factionBuilds.length);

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
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {isEditingExisting && !isFactionSlotsFull && (
            <button
              type="button"
              className="btn btn-sm btn-touch"
              disabled={unitIds.length === 0}
              data-testid="builder-save-new-btn"
              onClick={() => handleSave(true)}
            >
              Save as New
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary btn-touch"
            disabled={saveDisabled}
            data-testid="builder-save-btn"
            title={
              unitIds.length === 0
                ? 'Add at least 1 unit before saving'
                : !isEditingExisting && isFactionSlotsFull
                  ? `All ${MAX_CUSTOM_BUILDS_PER_GODDESS} custom build slots for ${faction} are full. Select an existing slot to overwrite or delete one.`
                  : isEditingExisting
                    ? 'Overwrite selected custom build slot'
                    : `Save custom build for ${faction} (${factionBuilds.length}/${MAX_CUSTOM_BUILDS_PER_GODDESS})`
            }
            onClick={() => handleSave(false)}
          >
            {isEditingExisting ? 'Update Build' : 'Save Build'}
          </button>
          <button type="button" className="btn btn-sm btn-touch" onClick={() => setScreen('title')}>
            ← Title
          </button>
        </div>
      </div>

      <div className="screen-scroll" style={{ alignItems: 'stretch' }}>
        <div style={{ width: '100%', maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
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
              <span className={`pill ${unitIds.length > tierCfg.max_squads ? 'pill-danger' : 'pill-flat'}`}>
                Squads {unitIds.length}/{tierCfg.max_squads}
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

          {/* 3 Custom Build Slots for Active Goddess */}
          <div
            className="builder-slots-bar"
            data-testid="builder-goddess-slots"
            data-faction={FACTION_META[faction].key}
          >
            <span className="rail-section-title" style={{ paddingTop: 0, marginRight: 4 }}>
              {faction} Custom Builds ({factionBuilds.length}/{MAX_CUSTOM_BUILDS_PER_GODDESS})
            </span>
            {factionBuilds.map((slot) => {
              const active = editingBuildId === slot.id;
              return (
                <div
                  key={slot.id}
                  data-faction={FACTION_META[slot.faction].key}
                  className={`builder-slot-chip ${active ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="builder-slot-load"
                    data-testid={`builder-slot-${slot.id}`}
                    onClick={() => {
                      setRosterName(slot.name);
                      setTier(slot.tier);
                      setUnitIds([...slot.unitIds]);
                      setEditingBuildId(slot.id);
                      setInspectedUnitId(null);
                      setInspectPose('idle');
                      pushToast(`Loaded "${slot.name}"`, 'info');
                    }}
                  >
                    <span className="builder-slot-name">{slot.name}</span>
                    <span className="font-mono text-muted tnum">
                      {slot.tier === 'small' ? '$24' : slot.tier === 'medium_ranked' ? '$48' : '$72'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost text-danger"
                    style={{ minHeight: 22, minWidth: 22, padding: '0 4px', fontSize: '0.85rem' }}
                    aria-label={`Delete ${slot.name}`}
                    title={`Delete ${slot.name}`}
                    onClick={() => handleDeleteBuild(slot.id)}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            {Array.from({ length: emptySlotCount }).map((_, i) => (
              <span key={`empty-${i}`} className="builder-slot-chip is-empty font-mono">
                Empty Slot
              </span>
            ))}
            {isEditingExisting && !isFactionSlotsFull && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ minHeight: 28, marginLeft: 'auto' }}
                onClick={() => {
                  const preset = getPresetsByFaction(faction).find((p) => p.tier === tier);
                  setEditingBuildId(null);
                  setRosterName(`${faction} Custom ${factionBuilds.length + 1}`);
                  setUnitIds(preset ? [...preset.unitIds] : []);
                }}
              >
                + New Slot
              </button>
            )}
          </div>

          {/* Collapsible Build Tools (Curve, Synergy, Presets & Share Code) */}
          <div className="builder-collapsible">
            <button
              type="button"
              className="builder-collapsible-toggle"
              data-testid="builder-tools-toggle"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((v) => !v)}
            >
              <span>Build Tools · Presets, Curve, Synergy &amp; Share</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span className={`pill tnum ${synergyOkCount === analytics.synergies.length ? 'pill-bull' : 'pill-flat'}`}>
                  {synergyOkCount}/{analytics.synergies.length} Checks
                </span>
                <span>{toolsOpen ? '▴' : '▾'}</span>
              </span>
            </button>
            {toolsOpen && (
              <div className="builder-collapsible-body">
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                  <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-inset)', border: '1px solid var(--border-default)' }}>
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

                  <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-inset)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div className="rail-section-title">Synergy Checklist</div>
                    {analytics.synergies.map((syn) => (
                      <div key={syn.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 'var(--type-micro)' }}>
                        <span className={syn.ok ? 'text-bull' : 'text-warn'}>
                          {syn.ok ? 'OK' : 'WARN'} · {syn.label}
                        </span>
                        <span className="text-muted">{syn.hint}</span>
                      </div>
                    ))}
                  </div>

                  <div style={{ padding: 10, borderRadius: 'var(--radius-md)', background: 'var(--surface-inset)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="rail-section-title">1-Click {faction} Presets &amp; Share Code</div>
                    <div className="builder-preset-strip">
                      {getPresetsByFaction(faction).map((p) => {
                        const isActivePreset =
                          !isEditingExisting &&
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
                              setEditingBuildId(null);
                              pushToast(`Loaded preset "${p.name}"`, 'info');
                            }}
                          >
                            {p.name} ({p.tier === 'small' ? '$24' : p.tier === 'medium_ranked' ? '$48' : '$72'})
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
                        {copiedCode ? 'Copied' : 'Export'}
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
              </div>
            )}
          </div>

          {/* Collapsible All Saved Builds across all Goddesses */}
          {savedArmies.length > 0 && (
            <div className="builder-collapsible">
              <button
                type="button"
                className="builder-collapsible-toggle"
                data-testid="builder-all-saved-toggle"
                aria-expanded={allSavedOpen}
                onClick={() => setAllSavedOpen((v) => !v)}
              >
                <span>All Saved Builds ({savedArmies.length}/20)</span>
                <span>{allSavedOpen ? '▴' : '▾'}</span>
              </button>
              {allSavedOpen && (
                <div className="builder-collapsible-body">
                  <div className="builder-saved-grid">
                    {savedArmies.map((a) => (
                      <div
                        key={a.id}
                        data-faction={FACTION_META[a.faction].key}
                        className="saved-army-card"
                      >
                        <button
                          type="button"
                          style={{ flex: 1, minWidth: 0, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 2, background: 'transparent', border: 'none', color: 'inherit', padding: 0, cursor: 'pointer' }}
                          onClick={() => {
                            setRosterName(a.name);
                            setFaction(a.faction);
                            setTier(a.tier);
                            setUnitIds([...a.unitIds]);
                            setEditingBuildId(a.id);
                            setInspectedUnitId(null);
                            setInspectPose('idle');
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
                          onClick={() => handleDeleteBuild(a.id)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Split Catalog + Inspector / Cart */}
          <div className="builder-split" style={{ minHeight: 360 }}>
            <div className="draft-roster-grid">
              {catalog.map((u) => {
                const { cnt, maxCopies, isMaxCopy, locked, addTitle } = getUnitAvailability(u);
                const isInspected = inspectedUnitId === u.id;
                const sprite = resolveSpritePath(spriteIndex, u.id, 'idle');
                return (
                  <article
                    key={u.id}
                    data-testid={`army-builder-unit-card-${u.id}`}
                    data-faction={FACTION_META[u.faction].key}
                    className={`draft-unit-card ${cnt > 0 ? 'is-picked' : ''} ${isInspected ? 'is-inspected' : ''}`}
                    style={{ opacity: locked ? 0.62 : 1, cursor: 'pointer' }}
                    onClick={() => inspectUnit(u.id)}
                  >
                    <button
                      type="button"
                      className="draft-unit-inspect-btn"
                      aria-pressed={isInspected}
                      style={{
                        all: 'unset',
                        display: 'flex',
                        gap: 8,
                        alignItems: 'center',
                        width: '100%',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        inspectUnit(u.id);
                      }}
                    >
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
                    </button>

                    <div className="font-mono tnum" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 'var(--type-micro)', color: 'var(--text-secondary)' }}>
                      <span>HP {u.hp}</span>
                      <span>ATK {u.atk}</span>
                      <span>DEF {u.def}</span>
                      {'footprint' in u && u.footprint === '2x2' && <span className="pill pill-indigo">2×2</span>}
                      {u.passive && <span className="pill pill-flat">Passive</span>}
                      {u.active && <span className="pill pill-hype">Active</span>}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 'auto' }}>
                      <span className={`font-mono tnum ${locked || isMaxCopy ? 'text-warn' : 'text-muted'}`} style={{ fontSize: 'var(--type-micro)' }}>
                        {locked ? 'Tier Locked' : `Copy ${cnt}/${maxCopies}`}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {cnt > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-touch"
                            aria-label={`Remove ${u.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeOneUnitById(u.id);
                            }}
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
                          onClick={(e) => {
                            e.stopPropagation();
                            addUnitById(u.id);
                          }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="builder-sidebar">
              {!useModalInspector && (
                inspectedUnit ? (
                  renderInspectorContent(inspectedUnit)
                ) : (
                  <div className="builder-inspector-empty" data-testid="army-builder-inspector-empty">
                    <div className="rail-section-title">Unit Inspector</div>
                    <p className="text-muted" style={{ margin: '4px 0 0', fontSize: 'var(--type-micro)', lineHeight: 1.45 }}>
                      Click any unit card to view base stats, traits, passives, and active skills before adding it.
                    </p>
                  </div>
                )
              )}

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
                      Empty roster — add units or open Build Tools for a 1-click preset.
                    </div>
                  )}
                  {Array.from(copyMap.entries()).map(([id, cnt]) => {
                    const def = data.unitsById[id] ?? data.executivesById[id] ?? data.signaturesById[id];
                    if (!def) return null;
                    const maxCopies = data.executivesById[id] || data.signaturesById[id] ? 1 : 3;
                    return (
                      <button
                        key={id}
                        type="button"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          width: '100%',
                          padding: '5px 7px',
                          background: inspectedUnitId === id ? 'rgba(129, 140, 248, 0.16)' : 'var(--surface-inset)',
                          border: inspectedUnitId === id ? '1px solid var(--accent-primary)' : '1px solid transparent',
                          borderRadius: 4,
                          fontSize: 'var(--type-micro)',
                          color: 'inherit',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                        onClick={() => inspectUnit(id)}
                      >
                        <UnitSwatch unitClass={def.class} size="sm" />
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{def.name}</span>
                        <span className="font-mono text-hype tnum">{formatCost(def.cost * cnt)}</span>
                        <span className={`pill tnum ${cnt > maxCopies ? 'pill-danger' : 'pill-flat'}`}>{cnt}/{maxCopies}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {useModalInspector && inspectedUnit && (
        <div
          className="modal-backdrop builder-inspector-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect ${inspectedUnit.name}`}
          data-testid="army-builder-inspector-modal"
          onClick={() => setInspectedUnitId(null)}
        >
          <div
            ref={inspectorModalRef}
            className="builder-inspector-modal"
            onClick={(e) => e.stopPropagation()}
          >
            {renderInspectorContent(inspectedUnit)}
          </div>
        </div>
      )}
    </div>
  );
};

