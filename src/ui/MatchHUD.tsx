/**
 * Nasdaqia Tactics Online v1 — Unified Match HUD (UX v2)
 * - `.is-desktop`: 3-col cockpit (46px Top Bar | Left Command Rail | Center Stage w/ #hud-flanks,
 *   #deploy-banner below it, collapsible #unit-dock | collapsible Right Intel Rail | 24px Ticker)
 * - `.is-mobile` Portrait (390x844): 42px+sa top bar, flex board, 3-state bottom Unit Sheet, 56px+sa thumb dock
 * - `.is-mobile` Landscape (844x390): 73% full-height board w/ non-blocking pill + 226px+sa right rail
 * - Mutually exclusive drawers with `×` close
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  HYPERSCALE_COST,
  assetUrl,
  computeEffectiveStats,
  computeVisibilityView,
  findPlayerGoddess,
  formatSquadAtkPct,
  getAlgorithmFlankStacks,
  getEffectiveAttackRange,
  getEffectiveGoddessSkillCost,
  getEffectiveMov,
  getEffectiveTerrainStats,
  getEffectiveTileType,
  getFlankForUnitPos,
  getGoddessMarketModifier,
  normalizeMapId,
  getHighGroundStructureAt,
  getLiveUnitCount,
  getSquadModelInfo,
  getUnitCoverStatus,
  getUnitPrimaryFlank,
  getUnitSignatureOrExecSkillId,
  getUnitTiles,
  getSkillCooldownRemaining,
  getSkillDefLookupInfo,
  hasAlphaInMatch,
  isUnitActiveOnBoard,
  isUnitFrozen,
  isUnitStunned,
  shouldShowUnitHighGroundBadge,
} from '../core';
import type { FlankIndex, UnitClass, UnitInstance, VisibilityView } from '../core';
import { BoardCanvas } from '../render';
import type { BoardCanvasHandle } from '../render/types';
import { resolveModelSpritePath, useGameStore } from '../state/gameStore';
import { ALPHA_ACTIVE_SUNSET_ID } from '../state/skillPreview';
import { CombatForecastCard } from './CombatForecastCard';
import { TickerRibbon } from './TickerRibbon';
import {
  FACTION_META,
  IconBolt,
  IconCamera,
  IconGear,
  IconLog,
  IconPalette,
  IconSidebar,
  IconSoundOff,
  IconSoundOn,
  TeamBadge,
  UnitSwatch,
  formatSignedPct,
  getBuffTierDisplay,
  normalizeUnitClassLabel,
  resolveSpritePath,
} from './uiIcons';

const LEGEND_CLASSES: ReadonlyArray<{ cls: UnitClass; hint: string }> = [
  { cls: 'Soldier', hint: 'Frontline' },
  { cls: 'Long Distance', hint: 'Rng 2–3' },
  { cls: 'Tank', hint: 'High DEF' },
  { cls: 'Fast Mover', hint: 'Charge' },
  { cls: 'Damage Dealer', hint: 'Burst' },
  { cls: 'Death Fodder', hint: 'Screen' },
  { cls: 'Special Forces', hint: 'Precise' },
  { cls: 'Siege', hint: 'Arc LOS' },
  { cls: 'Goddess', hint: 'Leader' },
  { cls: 'Executive', hint: 'C-Suite' },
  { cls: 'Signature', hint: '2×2 Titan' },
];

export const MatchHUD: React.FC = () => {
  const {
    data,
    mapThemes,
    spriteIndex,
    marketFeed,
    gameState,
    parsedMap,
    viewerPlayer,
    cameraPreset,
    setCameraPreset,
    prefs,
    cycleUiMode,
    audioMuted,
    toggleMute,
    isMobile,
    isLandscape,
    activeDrawer,
    openDrawer,
    closeAllDrawers,
    setHelpOpen,
    rightRailOpen,
    setRightRailOpen,
    rightRailTab,
    setRightRailTab,
    selectedUnitId,
    hoveredTile,
    hoveredScreenPos,
    setHoveredTile,
    pendingDeployUnitId,
    setPendingDeployUnitId,
    targetingSkill,
    setTargetingSkill,
    demolishMode,
    toggleDemolishMode,
    unitSheetState,
    setUnitSheetState,
    unitDockCollapsed,
    setUnitDockCollapsed,
    reachableMoves,
    attackableTiles,
    demolishableTargets,
    demolishableTiles,
    skillTargetTiles,
    deployZones,
    activeForecast,
    hoveredDemolishForecast,
    boardEvents,
    handleTileClick,
    handleUnitClick,
    autoDeployCurrentPlayer,
    confirmDeployment,
    triggerEndTurn,
    triggerUndoMove,
    triggerHyperscale,
    triggerSkillButton,
    confirmPreviewedSkill,
    castFlankSkill,
    resolveProPilotChoice,
    triggerRevealTwoDrive,
    leaveMatchToTitle,
    aiThinking,
    matchMode,
    setSelectedUnitId,
    pushToast,
  } = useGameStore();

  const boardRef = useRef<BoardCanvasHandle | null>(null);
  const lastProcessedBoardSeqRef = useRef<number>(0);

  // Per-unit selection state for Micro's interactive ProPilot prompt
  const [proPilotSelectedIds, setProPilotSelectedIds] = useState<string[]>([]);
  const activeProPilotPrompt = gameState ? gameState.players[gameState.activePlayer].proPilotPromptPending : null;
  const activeProPilotKey = activeProPilotPrompt && gameState
    ? `${gameState.activePlayer}:${activeProPilotPrompt.sourceSkillId}:${activeProPilotPrompt.unitInstanceIds.join(',')}`
    : null;

  useEffect(() => {
    if (!activeProPilotPrompt || !gameState) {
      setProPilotSelectedIds([]);
      return;
    }
    const ps = gameState.players[gameState.activePlayer];
    const maxAffordable =
      activeProPilotPrompt.perUnitCost > 0
        ? Math.floor(ps.hype / activeProPilotPrompt.perUnitCost)
        : activeProPilotPrompt.unitInstanceIds.length;
    setProPilotSelectedIds(activeProPilotPrompt.unitInstanceIds.slice(0, Math.max(0, maxAffordable)));
    // Reset only when a new prompt arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProPilotKey]);

  // Replay every newly arrived board visual event in strict monotonic seq order
  useEffect(() => {
    if (!boardRef.current || boardEvents.length === 0) return;
    for (const evt of boardEvents) {
      if (evt.seq <= lastProcessedBoardSeqRef.current) continue;
      lastProcessedBoardSeqRef.current = evt.seq;
      if (evt.kind === 'move' && evt.unitId && evt.path) {
        boardRef.current.triggerMoveAnim(evt.unitId, evt.path);
      } else if (evt.kind === 'attack' && evt.from && evt.to) {
        boardRef.current.triggerAttackAnim(
          evt.from,
          evt.to,
          evt.isCrit,
          evt.isMissile
        );
      } else if (evt.kind === 'popup' && evt.to && evt.text) {
        boardRef.current.triggerHitPopup(
          evt.to.x,
          evt.to.y,
          evt.text,
          evt.color
        );
      }
    }
  }, [boardEvents]);

  const mapTheme = useMemo(() => {
    if (!mapThemes || !gameState) return null;
    return mapThemes.maps[normalizeMapId(gameState.mapId)] ?? null;
  }, [gameState, mapThemes]);

  const visibilityView = useMemo<VisibilityView | null>(() => {
    if (!gameState) return null;
    const base = computeVisibilityView(gameState, viewerPlayer);
    // Conceal opponent deploy placements during DEPLOY phase unless spectator
    if (gameState.phase === 'DEPLOY') {
      const ownUnitIds = base.visibleUnitIds.filter(
        (id) => gameState.units[id]?.owner === viewerPlayer
      );
      const concealedEnemyCount = Object.values(gameState.units).filter(
        (u) => u.alive && u.owner !== viewerPlayer
      ).length;
      return {
        ...base,
        visibleUnitIds: ownUnitIds,
        concealedEnemyCount,
      };
    }
    return base;
  }, [gameState, viewerPlayer]);

  const selectedUnit = useMemo<UnitInstance | null>(() => {
    if (!gameState || !selectedUnitId) return null;
    return gameState.units[selectedUnitId] ?? null;
  }, [gameState, selectedUnitId]);

  const selectedUnitPassive = useMemo<{ name: string; description: string } | null>(() => {
    if (!data || !selectedUnit) return null;
    if (selectedUnit.roleCategory === 'goddess') {
      const g = data.goddessesById[selectedUnit.defId];
      return g ? { name: g.passive.name, description: g.passive.description } : null;
    }
    if (selectedUnit.roleCategory === 'executive') {
      const ex = data.executivesById[selectedUnit.defId];
      return ex?.passive ? { name: ex.passive.name, description: ex.passive.description } : null;
    }
    if (selectedUnit.roleCategory === 'signature') {
      const sig = data.signaturesById[selectedUnit.defId];
      return sig?.passive ? { name: sig.passive.name, description: sig.passive.description } : null;
    }
    if (selectedUnit.roleCategory === 'token') {
      const tok = data.tokensById[selectedUnit.defId];
      return tok?.passive ? { name: tok.passive.name, description: tok.passive.description } : null;
    }
    const base = data.unitsById[selectedUnit.defId];
    if (base?.passive) {
      return {
        name: base.passive.name ?? base.name,
        description: base.passive.description,
      };
    }
    return null;
  }, [data, selectedUnit]);

  const pendingDeployUnit = useMemo<UnitInstance | null>(() => {
    if (!gameState || gameState.phase !== 'DEPLOY' || !pendingDeployUnitId) return null;
    return gameState.units[pendingDeployUnitId] ?? null;
  }, [gameState, pendingDeployUnitId]);

  const boardReachableTiles = useMemo(() => {
    if (targetingSkill) {
      return skillTargetTiles.allyTiles.map((p) => ({
        x: p.x,
        y: p.y,
        crossesFlank: false,
        cost: 0,
      }));
    }
    return reachableMoves.map((m) => ({
      x: m.x,
      y: m.y,
      crossesFlank: m.crossesFlank,
      cost: m.cost,
    }));
  }, [reachableMoves, skillTargetTiles.allyTiles, targetingSkill]);

  const boardAttackableTiles = useMemo(
    () => (targetingSkill ? skillTargetTiles.enemyTiles : attackableTiles),
    [attackableTiles, skillTargetTiles.enemyTiles, targetingSkill]
  );

  const boardPendingDeployUnit = useMemo(() => {
    if (!pendingDeployUnit) return null;
    return {
      unitId: pendingDeployUnit.instanceId,
      defId: pendingDeployUnit.defId,
      unitClass: pendingDeployUnit.unitClass,
      footprint: pendingDeployUnit.footprint,
      owner: pendingDeployUnit.owner,
      name: pendingDeployUnit.name,
      faction: pendingDeployUnit.faction,
    };
  }, [pendingDeployUnit]);

  if (!gameState || !data) return null;

  const activePlayer = gameState.activePlayer;
  const activePs = gameState.players[activePlayer];
  const viewerPs = gameState.players[viewerPlayer];
  const commandPs = matchMode === 'hotseat' ? activePs : viewerPs;
  const commandGoddess = findPlayerGoddess(gameState, commandPs.id);
  const commandGoddessDef = commandGoddess ? data.goddessesById[commandGoddess.defId] : null;
  const facMeta = commandGoddess ? FACTION_META[commandGoddess.faction] : null;

  const selectedEffStats = selectedUnit ? computeEffectiveStats(gameState, selectedUnit) : null;
  const selectedEffMov = selectedUnit ? getEffectiveMov(gameState, selectedUnit) : null;
  const selectedEffRange = selectedUnit ? getEffectiveAttackRange(gameState, selectedUnit) : null;
  const selectedOnActiveHg = selectedUnit ? shouldShowUnitHighGroundBadge(gameState, selectedUnit) : false;
  const selectedHgStruct = selectedUnit ? getHighGroundStructureAt(gameState, selectedUnit.x, selectedUnit.y) : null;
  const selectedIsTwoDriveHidden = Boolean(
    selectedUnit &&
      selectedUnit.hiddenByTwoDrive &&
      !selectedUnit.revealedByPaidHype &&
      selectedUnit.owner !== viewerPlayer
  );
  const selectedCoverStatus =
    selectedUnit && !selectedIsTwoDriveHidden
      ? getUnitCoverStatus(gameState, selectedUnit)
      : 'none';
  const selectedModelInfo = selectedUnit ? getSquadModelInfo(selectedUnit) : null;
  const selectedGoddessMarket = (() => {
    if (!selectedUnit || selectedUnit.unitClass !== 'Goddess') return null;
    const mod = getGoddessMarketModifier(gameState.lockedMarketState, selectedUnit.faction);
    const isNeutral =
      gameState.rules.neutralMarketMode ||
      gameState.lockedMarketState.source === 'neutral_mode';
    const buffDisplay = getBuffTierDisplay(mod.buffTier);
    const atkStr = mod.atk > 0 ? `+${mod.atk}` : `${mod.atk}`;
    const defStr = mod.def > 0 ? `+${mod.def}` : `${mod.def}`;
    const hypeSuffix = mod.startingHype > 0 ? ` +${mod.startingHype}H` : '';
    const label = isNeutral
      ? `${mod.symbol} NEUTRAL`
      : `${mod.symbol} ${formatSignedPct(mod.dailyChangePct)} · ${atkStr}/${defStr}${hypeSuffix}`;
    const title = isNeutral
      ? `${mod.symbol} Neutral Market Mode (0 ATK / 0 DEF)`
      : `${mod.symbol} ${formatSignedPct(mod.dailyChangePct)} (${buffDisplay.label}): ${atkStr} ATK / ${defStr} DEF${mod.startingHype > 0 ? ` · +${mod.startingHype} Starting Hype` : ''}`;
    return {
      cls: isNeutral ? 'pill-flat' : buffDisplay.cls,
      label,
      title,
    };
  })();
  const selectedPortraitRel = selectedUnit
    ? resolveModelSpritePath(spriteIndex, selectedUnit.defId, 'idle', {
        isHyperscale: selectedUnit.isHyperscale,
        liveModels: selectedModelInfo?.models,
        baseModels: selectedUnit.baseModels,
      })
    : undefined;
  const selectedPortraitUrl = selectedPortraitRel
    ? assetUrl(selectedPortraitRel)
    : selectedUnit
      ? resolveSpritePath(spriteIndex, selectedUnit.defId, selectedUnit.isHyperscale ? 'hyperscaleIdle' : 'idle')
      : null;

  const selectedTileType = (() => {
    if (!selectedUnit) return 'plain';
    let best = getEffectiveTileType(gameState, selectedUnit.x, selectedUnit.y) ?? 'plain';
    let bestCoverDef = Number.NEGATIVE_INFINITY;
    for (const ut of getUnitTiles(selectedUnit)) {
      const effType = getEffectiveTileType(gameState, ut.x, ut.y);
      if (!effType) continue;
      const st = getEffectiveTerrainStats(gameState, ut.x, ut.y);
      const coverDef = st.isHighGround ? 0 : st.defBonus;
      if (coverDef > bestCoverDef) {
        bestCoverDef = coverDef;
        best = effType;
      }
    }
    return best;
  })();
  const selectedTileDef = data.tileDefsByType[selectedTileType];

  const p1Ex = gameState.exchangePoints.filter((e) => e.owner === 'p1').length;
  const p2Ex = gameState.exchangePoints.filter((e) => e.owner === 'p2').length;
  const totalExchangePoints = gameState.exchangePoints.length;
  const exchangePointTooltip = `Sticky Capture: +1 Hype when taken (max once per Exchange Point per player per round). Hold all ${totalExchangePoints} for 3 consecutive turns for Market Monopoly.`;

  const localDeployPlayer =
    matchMode === 'hotseat' || matchMode === 'online' || matchMode === 'ranked_online'
      ? viewerPlayer
      : 'p1';
  const myUnitsForDeploy = Object.values(gameState.units).filter(
    (u) => u.owner === localDeployPlayer
  );

  const myExecutives = Object.values(gameState.units).filter(
    (u) => u.owner === commandPs.id && u.roleCategory === 'executive' && u.alive
  );
  const mySignature = Object.values(gameState.units).find(
    (u) => u.owner === commandPs.id && u.roleCategory === 'signature' && u.alive
  );

  const isMyTurn = matchMode === 'hotseat' ? true : activePlayer === viewerPlayer;
  const isAlphaMatch = hasAlphaInMatch(gameState);
  const oppPs = gameState.players[commandPs.id === 'p1' ? 'p2' : 'p1'];
  const hypeReady = Boolean(
    commandGoddess && !commandGoddess.isHyperscale && commandPs.hype >= HYPERSCALE_COST
  );
  const canHyperscaleNow = Boolean(
    isMyTurn &&
      gameState.phase === 'PLAYING' &&
      hypeReady &&
      !activePs.proPilotPromptPending &&
      commandGoddess &&
      !isUnitStunned(commandGoddess) &&
      !isUnitFrozen(commandGoddess)
  );
  const canUndo = Boolean(gameState.pendingUndo && !gameState.pendingUndo.locked && isMyTurn);
  const undoTooltip = gameState.pendingUndo?.locked
    ? `LOCKED: ${gameState.pendingUndo.lockReason ?? 'Reveal / capture occurred'}`
    : 'Undo last move (U)';

  const roundRemainingBell = Math.max(0, gameState.roundCap - gameState.round + 1);
  const selectedTwoDriveMasked = Boolean(
    selectedUnit &&
      selectedUnit.owner !== viewerPlayer &&
      selectedUnit.hiddenByTwoDrive &&
      !selectedUnit.revealedByPaidHype
  );
  const forecastDefender = activeForecast ? gameState.units[activeForecast.targetId] ?? null : null;
  const forecastDefenderMasked = Boolean(
    forecastDefender &&
      forecastDefender.owner !== viewerPlayer &&
      forecastDefender.hiddenByTwoDrive &&
      !forecastDefender.revealedByPaidHype
  );
  const forecastSaviorWillTrigger = Boolean(
    !forecastDefenderMasked &&
      !gameState.closingBellActive &&
      forecastDefender &&
      !forecastDefender.saviorTriggered &&
      activeForecast &&
      !activeForecast.isLethal &&
      forecastDefender.hp - activeForecast.baseDamage > 0 &&
      (forecastDefender.hp - activeForecast.baseDamage) * 10 <= forecastDefender.maxHp &&
      Object.values(gameState.units).some(
        (u) =>
          isUnitActiveOnBoard(u) &&
          u.owner === forecastDefender.owner &&
          u.defId === 'MIC-EXC-2' &&
          getUnitPrimaryFlank(u, gameState.flankColumns) ===
            getUnitPrimaryFlank(forecastDefender, gameState.flankColumns)
      )
  );
  const showForecastCard = Boolean(
    activeForecast &&
      selectedUnit &&
      selectedUnit.alive &&
      forecastDefender &&
      forecastDefender.alive &&
      hoveredTile
  );

  const renderStatValue = (base: number, eff: number) => {
    const rounded = Math.round(eff);
    const delta = rounded - base;
    if (delta === 0) return <strong>{rounded}</strong>;
    return (
      <strong className={delta > 0 ? 'stat-delta-up' : 'stat-delta-down'}>
        {rounded} ({delta > 0 ? `+${delta}` : delta})
      </strong>
    );
  };

  const boardCanvasEl = (
    <BoardCanvas
      ref={boardRef}
      map={parsedMap}
      mapTheme={mapTheme}
      gameState={gameState}
      viewerPlayer={viewerPlayer}
      cameraPreset={cameraPreset}
      dayNightMode={prefs.dayNightMode}
      vixRegimeOverride={prefs.vixRegimeOverride}
      enableV11Terrain={gameState.rules.enableV11Terrain}
      selectedUnitId={selectedUnitId}
      hoveredTile={hoveredTile}
      reachableTiles={boardReachableTiles}
      attackableTiles={boardAttackableTiles}
      demolishableTiles={demolishableTiles}
      deployZones={deployZones}
      pendingDeployUnit={boardPendingDeployUnit}
      visibilityView={visibilityView}
      spriteIndex={spriteIndex}
      showCoords={prefs.showCoords}
      showFlankDividers={prefs.showFlankDividers}
      reducedMotion={prefs.reducedMotion}
      onTileClick={handleTileClick}
      onTileHover={setHoveredTile}
      onUnitClick={handleUnitClick}
      onCameraPresetChange={setCameraPreset}
    />
  );

  const selectedHgChip =
    selectedUnit && selectedOnActiveHg ? (
      <span className="passive-chip is-active" data-testid="unit-high-ground-badge">
        {selectedHgStruct?.damageState === 'cracked'
          ? `HIGH GROUND · CRACKED ${selectedHgStruct.structureHp}/${selectedHgStruct.maxStructureHp} HP`
          : 'HIGH GROUND'}
      </span>
    ) : null;

  const selectedCoverChip =
    selectedUnit && selectedCoverStatus !== 'none' ? (
      <span
        className="passive-chip is-active"
        data-testid="unit-cover-status-badge"
        data-cover-status={selectedCoverStatus}
        title={
          selectedCoverStatus === 'hidden'
            ? 'Hidden in cover (Forecast of War): concealed until an enemy moves adjacent (1 tile).'
            : 'In Cover: defense & ranged evasion cover active from trees or rubble.'
        }
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
      >
        <img
          src={assetUrl(
            selectedCoverStatus === 'hidden'
              ? 'assets/tiles/production/icons/hidden_cover_badge.webp'
              : 'assets/tiles/production/icons/cover_shield_badge.webp'
          )}
          alt=""
          aria-hidden="true"
          width={14}
          height={14}
          style={{ width: 14, height: 14, objectFit: 'contain', flexShrink: 0 }}
        />
        <span>{selectedCoverStatus === 'hidden' ? 'Hidden (Cover)' : 'In Cover'}</span>
      </span>
    ) : null;

  const demolishBtnEl =
    selectedUnit && isMyTurn && gameState.phase === 'PLAYING' && demolishableTargets.length > 0 ? (
      <button
        type="button"
        className={`btn btn-sm ${demolishMode ? 'btn-hype' : 'btn-ghost'}`}
        onClick={toggleDemolishMode}
        data-testid="demolish-building-btn"
        style={
          demolishMode
            ? undefined
            : { borderColor: 'rgba(245, 158, 11, 0.55)', color: '#fbbf24' }
        }
      >
        {demolishMode ? 'Cancel Demolish' : 'Demolish Building'}
      </button>
    ) : null;

  const demolishForecastCardEl =
    hoveredDemolishForecast &&
    hoveredDemolishForecast.structure &&
    (!showForecastCard || demolishMode) ? (
      <aside
        className="forecast-card tnum"
        data-testid="demolish-forecast-card"
        style={{
          position: 'fixed',
          left: hoveredScreenPos ? Math.min(Math.max(12, hoveredScreenPos.x + 18), window.innerWidth - 290) : 20,
          top: hoveredScreenPos ? Math.min(Math.max(58, hoveredScreenPos.y - 20), window.innerHeight - 210) : 96,
          width: 268,
          zIndex: 'var(--z-forecast)',
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          border: '1px solid rgba(245, 158, 11, 0.55)',
          pointerEvents: 'none',
        }}
      >
        <div className="font-display" style={{ fontSize: 'var(--type-ui)', color: '#fbbf24', letterSpacing: '0.04em' }}>
          DEMOLISH BUILDING
        </div>
        <div className="font-mono tnum text-primary" style={{ fontSize: 'var(--type-micro)' }}>
          {hoveredDemolishForecast.willCollapse
            ? `Structure ${hoveredDemolishForecast.structure.structureHp}/${hoveredDemolishForecast.structure.maxStructureHp} -> COLLAPSE TO RUBBLE`
            : `Structure ${hoveredDemolishForecast.structure.structureHp}/${hoveredDemolishForecast.structure.maxStructureHp} -> ${hoveredDemolishForecast.structure.structureHp - 1}/${hoveredDemolishForecast.structure.maxStructureHp} CRACKED`}
        </div>
        {hoveredDemolishForecast.unitsOnTile.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {hoveredDemolishForecast.unitsOnTile.map((u) => {
              const pen = hoveredDemolishForecast.fallPreview.find((p) => p.unitId === u.instanceId);
              return (
                <div key={u.instanceId} className="font-mono tnum text-secondary" style={{ fontSize: 10 }}>
                  {u.name}:{' '}
                  {hoveredDemolishForecast.willCollapse && pen
                    ? pen.ko
                      ? `-${pen.damage} FALL DMG (KO)`
                      : `-${pen.damage} FALL DMG (35% Max HP) + 1T STUN`
                    : 'Next hit collapses (35% Max HP + 1T STUN)'}
                </div>
              );
            })}
          </div>
        )}
        <div className="pill pill-warn" style={{ whiteSpace: 'normal', alignSelf: 'flex-start' }}>
          {hoveredDemolishForecast.willCollapse
            ? 'Collapses to low-cover rubble'
            : 'Leaves active high ground cracked'}
        </div>
      </aside>
    ) : null;

  // --- Shared Goddess Command Content (Left Rail on Desktop, Drawer on Mobile) ---
  const renderGoddessContent = () => {
    if (!commandGoddess || !commandGoddessDef || !facMeta) {
      return <div className="text-muted">No Goddess active.</div>;
    }
    const portrait = resolveSpritePath(
      spriteIndex,
      commandGoddess.defId,
      commandGoddess.isHyperscale ? 'hyperscaleIdle' : 'idle'
    );
    const hpPct = Math.max(0, Math.min(100, (commandGoddess.hp / Math.max(1, commandGoddess.maxHp)) * 100));
    const canHyperscale =
      isMyTurn &&
      gameState.phase === 'PLAYING' &&
      !commandGoddess.isHyperscale &&
      commandPs.hype >= HYPERSCALE_COST;

    // Live Goddess passive telemetry
    const myLiveCount = getLiveUnitCount(gameState, commandPs.id);
    const oppLiveCount = getLiveUnitCount(gameState, oppPs.id);
    const unitDeficit = oppLiveCount - myLiveCount;
    const flankNamesShort = ['WEST', 'CENTER', 'EAST'] as const;

    const renderPassiveTelemetry = () => {
      switch (commandGoddess.faction) {
        case 'Appla': {
          const p1On = commandPs.premiumMarginsPhase1Active;
          const p2Label =
            unitDeficit >= 4
              ? 'P2: +2 ATK (+3 Elite)'
              : unitDeficit >= 2
                ? 'P2: +1 ATK'
                : `P2: Even (${myLiveCount}v${oppLiveCount})`;
          return (
            <>
              <span className={`passive-chip ${p1On ? 'is-active' : ''}`}>
                P1: {p1On ? 'ACTIVE +1/+1' : 'OFF'}
              </span>
              <span className={`passive-chip ${unitDeficit >= 2 ? 'is-hype' : ''}`}>
                {p2Label}
              </span>
            </>
          );
        }
        case 'Micro': {
          const nextProPilotRound =
            gameState.round % 3 === 0 ? gameState.round : gameState.round + (3 - (gameState.round % 3));
          const isProPilotNow = gameState.round % 3 === 0;
          return (
            <>
              <span className={`passive-chip ${isProPilotNow ? 'is-active' : ''}`}>
                {isProPilotNow ? `ACTIVE R${gameState.round}!` : `Next: R${nextProPilotRound}`}
              </span>
              <span className="passive-chip is-hype">Siphons paid Hype</span>
            </>
          );
        }
        case 'Alpha': {
          const mFlankName = flankNamesShort[gameState.monetizedFlank] ?? 'CENTER';
          const nextRotate = gameState.monetizedFlankLastRotatedRound + 6;
          return (
            <>
              <span className="passive-chip is-hype">Monetized: {mFlankName} ($)</span>
              <span className="passive-chip is-active">+4H/KO · Rot R{nextRotate}</span>
            </>
          );
        }
        case 'Metty': {
          const s0 = getAlgorithmFlankStacks(gameState, 0);
          const s1 = getAlgorithmFlankStacks(gameState, 1);
          const s2 = getAlgorithmFlankStacks(gameState, 2);
          const bcp = commandPs.nextTurnBonusCp;
          const hasNextCp = bcp[0] > 0 || bcp[1] > 0 || bcp[2] > 0;
          return (
            <>
              <span className={`passive-chip ${s0 > 0 ? 'is-active' : ''}`}>
                W:+{s0}/-{s0}
              </span>
              <span className={`passive-chip ${s1 > 0 ? 'is-active' : ''}`}>
                C:+{s1}/-{s1}
              </span>
              <span className={`passive-chip ${s2 > 0 ? 'is-active' : ''}`}>
                E:+{s2}/-{s2}
              </span>
              {hasNextCp && (
                <span className="passive-chip is-hype">
                  Next CP: {bcp[0] > 0 ? `W+${bcp[0]} ` : ''}{bcp[1] > 0 ? `C+${bcp[1]} ` : ''}{bcp[2] > 0 ? `E+${bcp[2]}` : ''}
                </span>
              )}
            </>
          );
        }
        case 'Nivi': {
          const nextBoom = gameState.round % 2 === 0 ? gameState.round + 2 : gameState.round + 1;
          const nextBust =
            gameState.round % 4 === 0 ? gameState.round + 4 : gameState.round + (4 - (gameState.round % 4));
          const atRisk = myLiveCount < oppLiveCount;
          return (
            <>
              <span className="passive-chip is-hype">Boom R{nextBoom}</span>
              <span className={`passive-chip ${atRisk ? 'is-warn' : 'is-active'}`}>
                Bust R{nextBust}: {atRisk ? `AT RISK (${myLiveCount}v${oppLiveCount})` : `SAFE (${myLiveCount}v${oppLiveCount})`}
              </span>
            </>
          );
        }
      }
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="goddess-panel-card" data-faction={facMeta.key}>
          <div className="goddess-panel-stripe" />
          <div className="goddess-panel-body">
            <div className="goddess-hero-row">
              <div className={`goddess-portrait-box ${commandGoddess.isHyperscale ? 'is-hyperscale' : ''}`}>
                {portrait && <img src={portrait} alt={commandGoddess.name} />}
              </div>
              <div className="goddess-meta">
                <div className="goddess-name">
                  <span>{commandGoddess.name}</span>
                  <TeamBadge owner={commandPs.id} compact />
                </div>
                <div className="goddess-sub">
                  {facMeta.ticker} · {commandGoddess.isHyperscale ? facMeta.hyperForm : 'Human Form'}
                </div>
                {(() => {
                  const mMod = getGoddessMarketModifier(gameState.lockedMarketState, commandGoddess.faction);
                  const mBuff = getBuffTierDisplay(mMod.buffTier);
                  const mTone = mMod.atk > 0 ? 'bull' : mMod.atk < 0 ? 'bear' : 'flat';
                  const atkStr = mMod.atk > 0 ? `+${mMod.atk}` : `${mMod.atk}`;
                  const defStr = mMod.def > 0 ? `+${mMod.def}` : `${mMod.def}`;
                  return (
                    <div
                      className={`hud-goddess-market-pill hud-goddess-market-pill--${mTone} tnum`}
                      data-testid="hud-goddess-market-mod"
                      title={`${mMod.symbol} ${formatSignedPct(mMod.dailyChangePct)} (${mBuff.label}): ${atkStr} ATK / ${defStr} DEF${mMod.startingHype > 0 ? ' · +1 Starting Hype' : ''}`}
                    >
                      <span>{mMod.symbol} {formatSignedPct(mMod.dailyChangePct)}</span>
                      <span>·</span>
                      <span>{atkStr}/{defStr}</span>
                    </div>
                  );
                })()}
                <div className="tnum font-mono" style={{ fontSize: 'var(--type-micro)', marginTop: 3 }}>
                  HP {commandGoddess.hp}/{commandGoddess.maxHp}
                </div>
                <div className="hp-track" style={{ marginTop: 2 }}>
                  <div
                    className={`hp-fill ${commandPs.id === 'p1' ? 'hp-fill--p1' : 'hp-fill--p2'}`}
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* 12-Segment Hype Gauge */}
            <div className="hype-gauge-box">
              <div className="hype-label-row hype-value tnum">
                <span className="text-hype">HYPE</span>
                <span className="text-hype">
                  {commandPs.hype} / 12{' '}
                  <span style={{ opacity: 0.78, fontSize: '0.85em' }}>
                    {commandGoddess.isHyperscale
                      ? '· HYPER'
                      : commandPs.hype >= HYPERSCALE_COST
                        ? '· READY!'
                        : '· 10H HYPER'}
                  </span>
                </span>
              </div>
              <div className="hype-pips" aria-label={`Hype ${commandPs.hype} of 12`}>
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className={`hype-pip ${
                      i < commandPs.hype ? (commandPs.hype >= 10 ? 'is-peak' : 'is-lit') : ''
                    }`}
                  />
                ))}
              </div>
            </div>

            <button
              type="button"
              className={`btn btn-hype hyperscale-trigger btn-touch ${canHyperscale ? 'is-ready' : ''}`}
              disabled={!canHyperscale}
              onClick={triggerHyperscale}
            >
              {commandGoddess.isHyperscale ? 'HYPERSCALE ACTIVE' : 'HYPERSCALE (10H · 0 CP)'}
            </button>
          </div>
        </div>

        {/* Goddess Passive Live Status Card */}
        <div
          className="goddess-passive-card"
          data-testid="goddess-passive-card"
          data-faction={facMeta.key}
        >
          <div className="goddess-passive-head">
            <span className="goddess-passive-title">{commandGoddessDef.passive.name}</span>
            <span className="pill pill-indigo">PASSIVE</span>
          </div>
          <div className="goddess-passive-telemetry tnum">{renderPassiveTelemetry()}</div>
          <div className="goddess-passive-desc">{commandGoddessDef.passive.description}</div>
        </div>

        {/* Goddess Active Skills (Click to Inspect & Preview before Triggering) */}
        <div className="rail-section-title">
          <span>Goddess Skills</span>
          {commandGoddess.isHyperscale && <span className="pill pill-hype">-1H</span>}
        </div>
        <div className="skill-btn-list">
          {commandGoddessDef.active_skills.map((sk) => {
            const effCost = getEffectiveGoddessSkillCost(gameState, commandPs.id, sk.id, sk);
            const bellLocked = sk.disabled_during_closing_bell && gameState.closingBellActive;
            const cdTurns = getSkillCooldownRemaining(gameState, commandPs.id, sk.id);
            const unready =
              !isMyTurn ||
              gameState.phase !== 'PLAYING' ||
              bellLocked ||
              cdTurns > 0 ||
              commandPs.hype < effCost;
            const isTargeting = targetingSkill?.skillId === sk.id;

            return (
              <button
                key={sk.id}
                type="button"
                data-testid={`skill-btn-${sk.id}`}
                className={`skill-btn ${isTargeting ? 'is-active-target' : ''} ${unready ? 'is-unready' : ''}`}
                disabled={gameState.phase !== 'PLAYING'}
                onClick={() => triggerSkillButton(commandGoddess, sk.id, sk.name, effCost)}
              >
                <div className="skill-btn-top">
                  <span>{sk.name}</span>
                  <span className={`pill ${bellLocked || cdTurns > 0 ? 'pill-danger' : 'pill-hype'} tnum`}>
                    {bellLocked ? 'BELL LOCK' : cdTurns > 0 ? `CD ${cdTurns}T` : `${effCost}H`}
                  </span>
                </div>
                <div className="skill-btn-desc">{sk.description}</div>
              </button>
            );
          })}
        </div>

        {/* C-Suite Executives */}
        {myExecutives.length > 0 && (
          <>
            <div className="rail-section-title">C-Suite Executives</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {myExecutives.map((ex) => {
                const exSkill = getUnitSignatureOrExecSkillId(ex);
                const info = exSkill ? getSkillDefLookupInfo(exSkill) : null;
                return (
                  <button
                    key={ex.instanceId}
                    type="button"
                    className="vip-mini-card"
                    onClick={() => {
                      setSelectedUnitId(ex.instanceId);
                      if (isMobile) closeAllDrawers();
                    }}
                  >
                    <UnitSwatch unitClass="Executive" size="sm" />
                    <div className="vip-mini-info">
                      <div className="vip-mini-name">{ex.name}</div>
                      <div className="vip-mini-sub tnum">
                        HP {ex.hp}/{ex.maxHp} · {info ? `${info.name} (${info.cost}H)` : 'Passive'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Signature 2x2 Unit */}
        {mySignature && (
          <>
            <div className="rail-section-title">Signature 2×2</div>
            <button
              type="button"
              className="vip-mini-card"
              onClick={() => {
                setSelectedUnitId(mySignature.instanceId);
                if (isMobile) closeAllDrawers();
              }}
            >
              <UnitSwatch unitClass="Signature" size="sm" />
              <div className="vip-mini-info">
                <div className="vip-mini-name">{mySignature.name}</div>
                <div className="vip-mini-sub tnum">
                  HP {mySignature.hp}/{mySignature.maxHp} · {mySignature.hasActivatedThisTurn ? 'ACTED' : 'READY'}
                </div>
              </div>
            </button>
          </>
        )}
      </div>
    );
  };

  // --- Shared Battle Log Content (FoW-redacted for unspotted enemy activity) ---
  const renderLogContent = () => {
    const fogActive = Boolean(visibilityView?.fogOfWarActive);
    const visibleUnitSet = new Set(visibilityView?.visibleUnitIds ?? []);

    const formatLogMessage = (ev: (typeof gameState.events)[number]): string => {
      if (!fogActive) return ev.message;
      const isEnemy = Boolean(ev.player && ev.player !== viewerPlayer);
      if (!isEnemy) return ev.message;

      const actorSpotted = Boolean(ev.actorId && visibleUnitSet.has(ev.actorId));
      const targetIsViewer = Boolean(
        ev.targetId && gameState.units[ev.targetId]?.owner === viewerPlayer
      );

      if (ev.type === 'UNIT_DEPLOYED') {
        return actorSpotted ? ev.message : 'Enemy deployment detected in Forecast of War.';
      }
      if (
        ev.type === 'MOVE' ||
        ev.type === 'FLANK_CROSS' ||
        ev.type === 'UNDO_MOVE' ||
        ev.type === 'TOKEN_SPAWNED' ||
        ev.type === 'SUNSET'
      ) {
        return actorSpotted ? ev.message : 'Enemy activity detected in Forecast of War.';
      }
      if (
        (ev.type === 'SKILL_CAST' ||
          ev.type === 'EFFECT_APPLIED' ||
          ev.type === 'HYPERSCALE_TRANSFORM') &&
        !actorSpotted &&
        !targetIsViewer
      ) {
        return 'Enemy signal detected in Forecast of War.';
      }
      return ev.message;
    };

    return (
      <div className="battle-log-list" aria-live="polite" aria-atomic="false">
        {[...gameState.events].reverse().slice(0, 48).map((ev) => {
          const cls =
            ev.isCrit
              ? 'battle-log-entry--crit'
              : ev.type === 'CLOSING_BELL_START' || ev.type === 'MONOPOLY_TICK'
                ? 'battle-log-entry--bell'
                : ev.player === 'p1'
                  ? 'battle-log-entry--p1'
                  : ev.player === 'p2'
                    ? 'battle-log-entry--p2'
                    : '';
          return (
            <div key={ev.seq} className={`battle-log-entry tnum ${cls}`}>
              <span className="text-muted">R{String(ev.round).padStart(2, '0')} </span>
              <span>{formatLogMessage(ev)}</span>
            </div>
          );
        })}
      </div>
    );
  };

  // --- Shared Legend Content ---
  const renderLegendContent = () => (
    <div className="legend-list">
      {LEGEND_CLASSES.map((row) => (
        <div key={row.cls} className="legend-row">
          <UnitSwatch
            unitClass={row.cls}
            size="sm"
            colorblind={prefs.colorblindAssist}
          />
          <span className="legend-row-name">{row.cls}</span>
          <span className="legend-row-hint">{row.hint}</span>
        </div>
      ))}
      <div
        style={{
          marginTop: 6,
          padding: 7,
          borderRadius: 'var(--radius-xs)',
          background: 'var(--surface-inset)',
          fontFamily: 'var(--font-mono)',
          fontSize: 'var(--type-micro)',
          color: 'var(--text-muted)',
          lineHeight: 1.45,
        }}
      >
        <div><strong className="text-secondary">Grove:</strong> +1 DEF / -10% Rng</div>
        <div><strong className="text-secondary">Rubble:</strong> +2 DEF / -15% Rng</div>
        <div><strong className="text-secondary">Road:</strong> 1 MOV / +1 start</div>
        <div><strong className="text-secondary">High Ground ^:</strong> 2 MOV climb/exit · +1 Rng/+5% Hit · 2-HP demolish</div>
        <div title={exchangePointTooltip}><strong className="text-secondary">Exchange $:</strong> +0 DEF · {exchangePointTooltip}</div>
        <div><strong className="text-secondary">Flank Border:</strong> +3 MOV toll</div>
      </div>
    </div>
  );

  // --- Shared Board Overlays (#hud-flanks, #deploy-banner strictly BELOW it, Targeting & ProPilot) ---
  const boardTopOverlays = (
    <div className="board-top-overlays">
      {!(isMobile && isLandscape) && (
        <div id="hud-flanks" className="tnum">
          <span className={`flank-seg ${isAlphaMatch && gameState.monetizedFlank === 0 ? 'is-monetized' : ''}`}>
            W: {activePs.flankCp[0]} CP {isAlphaMatch && gameState.monetizedFlank === 0 && '$'}
          </span>
          <span className="flank-seg-sep">|</span>
          <span className={`flank-seg ${isAlphaMatch && gameState.monetizedFlank === 1 ? 'is-monetized' : ''}`}>
            C: {activePs.flankCp[1]} CP {isAlphaMatch && gameState.monetizedFlank === 1 && '$'}
          </span>
          <span className="flank-seg-sep">|</span>
          <span className={`flank-seg ${isAlphaMatch && gameState.monetizedFlank === 2 ? 'is-monetized' : ''}`}>
            E: {activePs.flankCp[2]} CP {isAlphaMatch && gameState.monetizedFlank === 2 && '$'}
          </span>
        </div>
      )}

      {/* #deploy-banner strictly mounted BELOW #hud-flanks */}
      {gameState.phase === 'DEPLOY' && (
        <div id="deploy-banner" role="region" aria-label="Deployment controls">
          <strong className="font-display text-hype" style={{ fontSize: 'var(--type-ui)' }}>
            DEPLOY {viewerPlayer.toUpperCase()}
          </strong>
          <div className="deploy-unit-tray">
            {myUnitsForDeploy.map((u) => (
              <button
                key={u.instanceId}
                type="button"
                className={`deploy-chip ${pendingDeployUnitId === u.instanceId ? 'is-selected' : ''}`}
                onClick={() => setPendingDeployUnitId(u.instanceId)}
              >
                <UnitSwatch unitClass={u.unitClass} size="sm" />
                <span>{u.name}</span>
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-sm" onClick={autoDeployCurrentPlayer}>
            Auto-Place
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={confirmDeployment}>
            Lock Deploy
          </button>
        </div>
      )}

      {/* Active Skill Preview & Confirmation Card (Inspect before Triggering) */}
      {targetingSkill && (() => {
        const isSwapTwo = targetingSkill.targetType === 'swap_two';
        const isInstant =
          targetingSkill.targetType === 'none' || targetingSkill.targetType === 'sunset_self';
        const picked = targetingSkill.selectedTargets ?? [];
        const firstUnit = picked[0] ? gameState.units[picked[0]] : null;
        const actor = gameState.units[targetingSkill.actorId];
        const actorFlankName = actor
          ? (['WEST', 'CENTER', 'EAST'][getFlankForUnitPos(gameState, { x: actor.x, y: actor.y })] ?? '')
          : '';
        return (
          <div
            className={`skill-preview-card ${targetingSkill.canCast ? '' : 'is-blocked'}`}
            data-testid="skill-preview-card"
            role="dialog"
            aria-label={`Ability preview: ${targetingSkill.skillName}`}
          >
            <div className="skill-preview-head">
              <div className="skill-preview-title-group">
                <span className="skill-preview-name" data-testid="skill-preview-name">
                  {targetingSkill.skillName}
                </span>
                <span className="pill pill-indigo">{targetingSkill.categoryLabel}</span>
                <span className="pill pill-hype tnum">
                  {targetingSkill.targetType === 'sunset_self'
                    ? '+1H · 0 CP'
                    : `${targetingSkill.hypeCost}H`}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setTargetingSkill(null)}
                aria-label="Close ability preview"
              >
                ×
              </button>
            </div>

            <div className="skill-preview-desc" data-testid="skill-preview-desc">
              {targetingSkill.description}
            </div>

            {targetingSkill.targetRuleBadges && (
              <div
                className="skill-preview-rules"
                data-testid="skill-preview-targeting-rules"
              >
                <div className="skill-preview-rule-row">
                  <span className="pill pill-bull">CAN TARGET</span>
                  <span>{targetingSkill.targetRuleBadges.canTarget}</span>
                </div>
                <div className="skill-preview-rule-row">
                  <span className="pill pill-bear">IMMUNE / EXCLUDED</span>
                  <span>{targetingSkill.targetRuleBadges.cannotTarget}</span>
                </div>
              </div>
            )}

            <div className="skill-preview-meta tnum">
              <span>Actor: {targetingSkill.actorName}</span>
              {targetingSkill.discountNote && (
                <span className="text-hype">· {targetingSkill.discountNote}</span>
              )}
              {targetingSkill.timingNote && <span>· {targetingSkill.timingNote}</span>}
              {targetingSkill.validTargetCount !== undefined && targetingSkill.canCast && (
                <span className={targetingSkill.validTargetCount > 0 ? 'text-bull' : 'text-bear'}>
                  · {targetingSkill.validTargetCount} eligible target
                  {targetingSkill.validTargetCount === 1 ? '' : 's'} highlighted
                </span>
              )}
              {(targetingSkill.targetRuleBadges?.immuneEnemyCount ?? 0) > 0 && (
                <span className="text-muted">
                  · {targetingSkill.targetRuleBadges?.immuneEnemyCount} enemy unit
                  {targetingSkill.targetRuleBadges?.immuneEnemyCount === 1 ? '' : 's'} immune/excluded
                </span>
              )}
            </div>

            {!targetingSkill.canCast && targetingSkill.disabledReason && (
              <div className="skill-preview-reason" data-testid="skill-preview-reason">
                {targetingSkill.disabledReason}
              </div>
            )}

            <div className="skill-preview-meta">
              {isSwapTwo
                ? firstUnit
                  ? `Step 2/2: ${firstUnit.name} locked → click a non-Elite in another flank`
                  : `Step 1/2: Click a non-Elite unit in ${actorFlankName} flank`
                : targetingSkill.targetHint}
            </div>

            <div className="skill-preview-actions">
              {isInstant && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary btn-touch"
                  data-testid="skill-confirm-cast-btn"
                  disabled={!targetingSkill.canCast}
                  onClick={confirmPreviewedSkill}
                >
                  {targetingSkill.targetType === 'sunset_self'
                    ? 'Confirm Sunset (+1H)'
                    : `Activate ${targetingSkill.skillName} (${targetingSkill.hypeCost}H)`}
                </button>
              )}

              {targetingSkill.targetType === 'flank' && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-hype btn-touch"
                    data-testid="skill-flank-btn-0"
                    disabled={!targetingSkill.canCast}
                    onClick={() => castFlankSkill(0 as FlankIndex)}
                  >
                    Cast West
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-hype btn-touch"
                    data-testid="skill-flank-btn-1"
                    disabled={!targetingSkill.canCast}
                    onClick={() => castFlankSkill(1 as FlankIndex)}
                  >
                    Cast Center
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-hype btn-touch"
                    data-testid="skill-flank-btn-2"
                    disabled={!targetingSkill.canCast}
                    onClick={() => castFlankSkill(2 as FlankIndex)}
                  >
                    Cast East
                  </button>
                </>
              )}

              {isSwapTwo && firstUnit && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setTargetingSkill({ ...targetingSkill, selectedTargets: [] })}
                >
                  Change 1st
                </button>
              )}

              <button
                type="button"
                className="btn btn-sm"
                data-testid="skill-preview-cancel-btn"
                onClick={() => setTargetingSkill(null)}
              >
                Cancel (Esc)
              </button>
            </div>
          </div>
        );
      })()}

      {/* ProPilot Interactive Prompt (per-unit checkboxes + Bulk Buyout for ProPilot 365) */}
      {isMyTurn && activePs.proPilotPromptPending && (() => {
        const prompt = activePs.proPilotPromptPending;
        const selectedCost = proPilotSelectedIds.length * prompt.perUnitCost;
        const canPaySelected = proPilotSelectedIds.length > 0 && activePs.hype >= selectedCost;
        const canBulkBuyout =
          prompt.bulkBuyoutCost !== null && activePs.hype >= prompt.bulkBuyoutCost;
        const toggleUnit = (uid: string) => {
          setProPilotSelectedIds((prev) => {
            if (prev.includes(uid)) return prev.filter((id) => id !== uid);
            const nextCost = (prev.length + 1) * prompt.perUnitCost;
            if (nextCost > activePs.hype) return prev;
            return [...prev, uid];
          });
        };
        return (
          <div className="propilot-modal-bar" role="alertdialog" aria-label="ProPilot alert">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <strong className="font-display" style={{ color: '#93c5fd' }}>
                {prompt.sourceSkillId === 'MIC-SIG-ACT' ? 'PROPILOT 365 DISRUPTION' : 'PROPILOT DISRUPTION'}
              </strong>
              <span className="pill pill-hype tnum">Hype: {activePs.hype}</span>
            </div>
            <div className="text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
              Check units to pay {prompt.perUnitCost}H each to unlock movement
              {prompt.siphonToOpponent ? ' (siphoned to Micro)' : ''}. Unchecked units stay locked this turn
              {prompt.bulkBuyoutCost !== null ? `, or drain ${prompt.bulkBuyoutCost}H bulk buyout.` : '.'}
            </div>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                maxHeight: 136,
                overflowY: 'auto',
                paddingRight: 2,
              }}
            >
              {prompt.unitInstanceIds.map((uid) => {
                const u = gameState.units[uid];
                if (!u) return null;
                const checked = proPilotSelectedIds.includes(uid);
                const disabledCheck =
                  !checked && (proPilotSelectedIds.length + 1) * prompt.perUnitCost > activePs.hype;
                const flankTag = ['W', 'C', 'E'][getFlankForUnitPos(gameState, { x: u.x, y: u.y })] ?? '?';
                return (
                  <label
                    key={uid}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: '4px 7px',
                      borderRadius: 'var(--radius-xs)',
                      background: checked ? 'rgba(56, 189, 248, 0.16)' : 'rgba(5, 8, 15, 0.45)',
                      border: `1px solid ${checked ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)'}`,
                      fontSize: 'var(--type-micro)',
                      cursor: disabledCheck ? 'not-allowed' : 'pointer',
                      opacity: disabledCheck ? 0.55 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabledCheck}
                      onChange={() => toggleUnit(uid)}
                    />
                    <UnitSwatch unitClass={u.unitClass} size="sm" />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {u.name}
                    </span>
                    <span className="font-mono tnum text-muted">
                      {flankTag} · {u.hp}/{u.maxHp}
                    </span>
                    <span className="pill pill-hype tnum">{prompt.perUnitCost}H</span>
                  </label>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!canPaySelected}
                onClick={() => resolveProPilotChoice(proPilotSelectedIds, false)}
              >
                Pay Selected ({selectedCost}H)
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => resolveProPilotChoice([], false)}
              >
                Skip All (Stay Locked)
              </button>
              {prompt.bulkBuyoutCost !== null && (
                <button
                  type="button"
                  className="btn btn-sm btn-hype"
                  disabled={!canBulkBuyout}
                  onClick={() => resolveProPilotChoice([], true)}
                >
                  Bulk Buyout ({prompt.bulkBuyoutCost}H)
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );

  // Selected Unit active skill button helper (always clickable to preview before triggering)
  const renderSelectedUnitSkillBtn = (u: UnitInstance) => {
    if (u.owner !== activePlayer || !isMyTurn || !isUnitActiveOnBoard(u) || gameState.phase !== 'PLAYING') {
      return null;
    }
    if (u.roleCategory === 'executive' || u.roleCategory === 'signature') {
      const skId = getUnitSignatureOrExecSkillId(u);
      const info = skId ? getSkillDefLookupInfo(skId) : null;
      if (skId && info) {
        const bellLocked = info.disabledCB && gameState.closingBellActive;
        const isTargeting = targetingSkill?.skillId === skId;
        const unready = bellLocked || activePs.hype < info.cost;
        return (
          <button
            type="button"
            data-testid={`unit-skill-btn-${skId}`}
            className={`btn btn-sm ${isTargeting ? 'btn-primary' : 'btn-hype'} btn-touch ${unready ? 'is-unready' : ''}`}
            onClick={() => triggerSkillButton(u, skId, info.name, info.cost)}
          >
            {bellLocked ? `${info.name} (BELL LOCK)` : `${info.name} (${info.cost}H)`}
          </button>
        );
      }
    }
    // Alpha Active Sunset button for own squad <30% HP inside Monetized Flank
    if (
      activePs.faction === 'Alpha' &&
      (u.roleCategory === 'base' || u.roleCategory === 'token') &&
      getFlankForUnitPos(gameState, { x: u.x, y: u.y }) === gameState.monetizedFlank &&
      u.hp * 10 < u.maxHp * 3
    ) {
      return (
        <button
          type="button"
          data-testid="unit-skill-btn-ALP-ACTIVE-SUNSET"
          className="btn btn-sm btn-warn btn-touch"
          onClick={() => triggerSkillButton(u, ALPHA_ACTIVE_SUNSET_ID, 'Active Sunset', 0)}
        >
          Sunset (+1H)
        </button>
      );
    }
    return null;
  };

  // --- Shared Unit Actions for TwoDrive reveal ---
  const revealEnemyBtn =
    selectedUnit &&
    selectedUnit.owner !== viewerPlayer &&
    selectedUnit.hiddenByTwoDrive &&
    !selectedUnit.revealedByPaidHype &&
    isMyTurn ? (
      <button
        type="button"
        className="btn btn-sm btn-primary btn-touch"
        disabled={activePs.hype < 1}
        onClick={() => triggerRevealTwoDrive(selectedUnit.instanceId)}
      >
        Reveal TwoDrive (1H)
      </button>
    ) : null;

  // =========================================================================
  // MOBILE LANDSCAPE LAYOUT (844x390 — 73% full-height board + 226px rail)
  // =========================================================================
  if (isMobile && isLandscape) {
    return (
      <div className="match-shell is-landscape">
        <main
          className="mobile-landscape-field"
          aria-label="Tactical Board"
          onPointerLeave={() => setHoveredTile(null, null)}
        >
          {boardCanvasEl}
          <div className="landscape-status-pill tnum">
            <span className={activePlayer === 'p1' ? 'text-p1' : 'text-p2'}>
              {activePlayer === 'p1' ? '▲ P1' : '▼ P2'}
            </span>
            <span>R{String(gameState.round).padStart(2, '0')}/{gameState.roundCap}</span>
            <span>
              W{activePs.flankCp[0]} C{activePs.flankCp[1]} E{activePs.flankCp[2]}
            </span>
            <button
              type="button"
              className={`mobile-hype-pill tnum ${hypeReady ? 'is-ready' : ''}`}
              data-testid="landscape-hype-counter"
              onClick={() => openDrawer('goddess')}
              title={`Hype ${commandPs.hype}/12 (Opp: ${oppPs.hype}/12)`}
            >
              H {commandPs.hype}/12
            </button>
          </div>
          {(gameState.phase === 'DEPLOY' || targetingSkill !== null || (isMyTurn && activePs.proPilotPromptPending !== null)) &&
            boardTopOverlays}
        </main>

        <aside className="mobile-landscape-rail" aria-label="Command Rail">
          <div className="scroll-y" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {selectedUnit ? (
              selectedTwoDriveMasked ? (
                <div style={{ padding: 6, background: 'var(--surface-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 5 }} data-testid="unit-inspector-twodrive-masked">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <UnitSwatch unitClass="Soldier" size="sm" />
                    <strong className="font-display" style={{ fontSize: '0.88rem', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      TwoDrive Syncing...
                    </strong>
                    <TeamBadge owner={selectedUnit.owner} compact />
                  </div>
                  <div className="font-mono tnum text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
                    HP ?/? · Stats hidden by TwoDrive
                  </div>
                  {revealEnemyBtn}
                </div>
              ) : (
                <div style={{ padding: 6, background: 'var(--surface-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-default)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <UnitSwatch unitClass={selectedUnit.unitClass} size="sm" />
                    <strong className="font-display" style={{ fontSize: '0.88rem', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {selectedUnit.name}
                    </strong>
                    <TeamBadge owner={selectedUnit.owner} compact />
                  </div>
                  <div
                    className="font-mono tnum"
                    style={{ fontSize: 'var(--type-micro)', color: 'var(--text-secondary)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}
                    title={selectedEffStats?.modifiers.join(' · ') || undefined}
                  >
                    <span>HP {selectedUnit.hp}/{selectedUnit.maxHp}</span>
                    <span>ATK {renderStatValue(selectedUnit.atk, selectedEffStats?.atk ?? selectedUnit.atk)}</span>
                    <span>DEF {renderStatValue(selectedUnit.def, selectedEffStats?.def ?? selectedUnit.def)}</span>
                    <span>MOV {renderStatValue(selectedUnit.mov, selectedEffMov ?? selectedUnit.mov)}</span>
                  </div>
                  <div
                    className="text-muted font-mono"
                    style={{ fontSize: 'var(--type-micro)' }}
                    title={selectedTileType === 'exchange_point' ? exchangePointTooltip : undefined}
                  >
                    {normalizeUnitClassLabel(selectedUnit.tier, selectedUnit.unitClass)} · {selectedTileDef?.in_world_name.split('/')[0] ?? selectedTileType}
                  </div>
                  {selectedUnit.baseModels > 1 && selectedModelInfo && (
                    <span
                      className={`pill tnum ${selectedModelInfo.models < selectedUnit.baseModels ? 'pill-warn' : 'pill-bull'}`}
                      data-testid="unit-models-pill"
                    >
                      MODELS {selectedModelInfo.models}/{selectedUnit.baseModels} ({formatSquadAtkPct(selectedModelInfo.atkMultiplier)} ATK)
                    </span>
                  )}
                  {selectedGoddessMarket && (
                    <span
                      className={`pill tnum ${selectedGoddessMarket.cls}`}
                      data-testid="unit-market-pill"
                      title={selectedGoddessMarket.title}
                    >
                      {selectedGoddessMarket.label}
                    </span>
                  )}
                  {selectedUnit.algorithmAtkStacks > 0 && (
                    <span className="passive-chip is-active tnum" data-testid="unit-algorithm-badge">
                      ALG +{selectedUnit.algorithmAtkStacks}/-{selectedUnit.algorithmDefStacks}
                    </span>
                  )}
                  {selectedHgChip}
                  {selectedCoverChip}
                  {isUnitStunned(selectedUnit) && (
                    <span className="passive-chip is-warn" data-testid="unit-stunned-badge">STUNNED</span>
                  )}
                  {renderSelectedUnitSkillBtn(selectedUnit)}
                  {demolishBtnEl}
                  {revealEnemyBtn}
                </div>
              )
            ) : (
              <div style={{ padding: 8, background: 'var(--surface-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-hairline)', fontSize: 'var(--type-micro)', color: 'var(--text-secondary)' }}>
                <div className="font-display text-primary" style={{ marginBottom: 4 }}>
                  {gameState.phase === 'DEPLOY' ? 'DEPLOYMENT' : aiThinking ? 'AI THINKING…' : 'SELECT A UNIT'}
                </div>
                <div className="font-mono tnum">
                  Exchanges: <span className="text-p1">▲{p1Ex}</span> / <span className="text-p2">▼{p2Ex}</span>
                </div>
              </div>
            )}
          </div>

          <div className="landscape-icon-row">
            <button
              type="button"
              className={`mobile-dock-btn ${activeDrawer === 'goddess' ? 'active' : ''}`}
              onClick={() => openDrawer('goddess')}
              aria-label="Goddess panel"
            >
              <IconBolt size={18} />
            </button>
            <button
              type="button"
              className={`mobile-dock-btn ${activeDrawer === 'log' ? 'active' : ''}`}
              onClick={() => openDrawer('log')}
              aria-label="Battle log"
            >
              <IconLog size={18} />
            </button>
            <button
              type="button"
              className={`mobile-dock-btn ${activeDrawer === 'legend' ? 'active' : ''}`}
              onClick={() => openDrawer('legend')}
              aria-label="Unit legend"
            >
              <IconPalette size={18} />
            </button>
            <button
              type="button"
              className="mobile-dock-btn"
              onClick={() =>
                setCameraPreset(
                  cameraPreset === 'orbit_2_5d'
                    ? 'top_down'
                    : cameraPreset === 'top_down'
                      ? 'eye_level'
                      : 'orbit_2_5d'
                )
              }
              aria-label="Cycle camera"
            >
              <IconCamera size={18} />
            </button>
            <button
              type="button"
              className={`mobile-dock-btn ${activeDrawer === 'settings' ? 'active' : ''}`}
              onClick={() => openDrawer('settings')}
              aria-label="Settings"
            >
              <IconGear size={18} />
            </button>
          </div>

          <button
            type="button"
            className="btn btn-endturn btn-touch"
            style={{ width: '100%', minHeight: 46 }}
            disabled={!isMyTurn || gameState.phase !== 'PLAYING'}
            onClick={triggerEndTurn}
          >
            {aiThinking ? 'AI TURN…' : 'END TURN'}
          </button>
        </aside>

        {/* Mutually Exclusive Mobile Drawers */}
        {activeDrawer && activeDrawer !== 'settings' && (
          <div
            className="mobile-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={
              activeDrawer === 'goddess'
                ? 'Goddess and Skills'
                : activeDrawer === 'log'
                  ? 'Battle Log'
                  : 'Unit and Terrain Legend'
            }
            onClick={(e) => {
              if (e.target === e.currentTarget) closeAllDrawers();
            }}
          >
            <div className="mobile-drawer-panel">
              <div className="drawer-header">
                <span className="drawer-title">
                  {activeDrawer === 'goddess'
                    ? 'Goddess & Skills'
                    : activeDrawer === 'log'
                      ? 'Battle Log'
                      : 'Unit & Terrain Legend'}
                </span>
                <button type="button" className="drawer-close-btn" onClick={closeAllDrawers} aria-label="Close drawer">
                  ×
                </button>
              </div>
              <div className="drawer-body scroll-y">
                {activeDrawer === 'goddess'
                  ? renderGoddessContent()
                  : activeDrawer === 'log'
                    ? renderLogContent()
                    : renderLegendContent()}
              </div>
            </div>
          </div>
        )}

        {showForecastCard && activeForecast && selectedUnit && forecastDefender && (
          <CombatForecastCard
            forecast={activeForecast}
            attacker={selectedUnit}
            defender={forecastDefender}
            anchorPos={hoveredScreenPos}
            saviorWillTrigger={forecastSaviorWillTrigger}
            defenderMasked={forecastDefenderMasked}
          />
        )}
        {demolishForecastCardEl}
      </div>
    );
  }

  // =========================================================================
  // MOBILE PORTRAIT LAYOUT (390x844 — Slim Top Bar | Flex Board | 3-State Sheet | Thumb Dock)
  // =========================================================================
  if (isMobile) {
    return (
      <div className="match-shell">
        <header className="mobile-top-bar" role="banner">
          <div className="mobile-top-status tnum">
            <span className={activePlayer === 'p1' ? 'text-p1' : 'text-p2'}>
              {activePlayer === 'p1' ? '▲P1' : '▼P2'}
            </span>
            <span>R{String(gameState.round).padStart(2, '0')}/{gameState.roundCap}</span>
            <span className="text-muted">
              W{activePs.flankCp[0]}C{activePs.flankCp[1]}E{activePs.flankCp[2]}
            </span>
            <button
              type="button"
              className={`mobile-hype-pill tnum ${hypeReady ? 'is-ready' : ''}`}
              data-testid="mobile-hype-counter"
              onClick={() => openDrawer('goddess')}
              title={`Hype ${commandPs.hype}/12 (Opp: ${oppPs.hype}/12)`}
            >
              H {commandPs.hype}/12
            </button>
            <span className="text-hype">${p1Ex}-{p2Ex}</span>
          </div>
          <div className="mobile-top-actions">
            <button
              type="button"
              className="mobile-icon-btn"
              onClick={() => openDrawer('settings')}
              aria-label="Settings"
            >
              <IconGear size={16} />
            </button>
          </div>
        </header>

        <main
          className="mobile-board-stage"
          aria-label="Tactical Board"
          onPointerLeave={() => setHoveredTile(null, null)}
        >
          {boardCanvasEl}
          {boardTopOverlays}

          {/* 3-State Sliding Bottom Unit Sheet */}
          <div
            className={`mobile-unit-sheet state-${selectedUnit ? unitSheetState : 0}`}
            aria-hidden={!selectedUnit || unitSheetState === 0}
          >
            {selectedUnit && (
              <>
                <button
                  type="button"
                  className="sheet-handle-bar"
                  style={{ border: 'none', background: 'transparent', width: '100%' }}
                  aria-label={unitSheetState === 2 ? 'Collapse unit details' : 'Expand unit details'}
                  onClick={() => setUnitSheetState(unitSheetState === 2 ? 1 : 2)}
                >
                  <span className="sheet-handle-pill" />
                </button>
                <div className="sheet-summary-row">
                  <UnitSwatch
                    unitClass={selectedTwoDriveMasked ? 'Soldier' : selectedUnit.unitClass}
                    colorblind={prefs.colorblindAssist}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <strong className="font-display" style={{ fontSize: '0.92rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {selectedTwoDriveMasked ? 'TwoDrive Syncing...' : selectedUnit.name}
                      </strong>
                      <TeamBadge owner={selectedUnit.owner} compact />
                    </div>
                    {selectedTwoDriveMasked ? (
                      <div className="font-mono tnum text-secondary" style={{ fontSize: 'var(--type-micro)' }} data-testid="unit-inspector-twodrive-masked">
                        HP ?/? · Stats hidden by TwoDrive
                      </div>
                    ) : (
                      <>
                        <div className="font-mono tnum text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
                          HP {selectedUnit.hp}/{selectedUnit.maxHp} · ATK {renderStatValue(selectedUnit.atk, selectedEffStats?.atk ?? selectedUnit.atk)} · D{Math.round(selectedEffStats?.def ?? selectedUnit.def)} M{selectedEffMov ?? selectedUnit.mov} R{selectedEffRange?.min ?? selectedUnit.rangeMin}-{selectedEffRange?.max ?? selectedUnit.rangeMax}
                          {(selectedEffRange?.highGroundBonusRange ?? 0) > 0 && (
                            <span className="stat-delta-up"> (+{selectedEffRange!.highGroundBonusRange})</span>
                          )}
                        </div>
                        {selectedUnit.baseModels > 1 && selectedModelInfo && (
                          <div style={{ marginTop: 2 }}>
                            <span
                              className={`pill tnum ${selectedModelInfo.models < selectedUnit.baseModels ? 'pill-warn' : 'pill-bull'}`}
                              data-testid="unit-models-pill"
                            >
                              MODELS {selectedModelInfo.models}/{selectedUnit.baseModels} ({formatSquadAtkPct(selectedModelInfo.atkMultiplier)} ATK)
                            </span>
                          </div>
                        )}
                        {selectedGoddessMarket && (
                          <div style={{ marginTop: 2 }}>
                            <span
                              className={`pill tnum ${selectedGoddessMarket.cls}`}
                              data-testid="unit-market-pill"
                              title={selectedGoddessMarket.title}
                            >
                              {selectedGoddessMarket.label}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-touch"
                    style={{ minWidth: 40, minHeight: 40 }}
                    onClick={() => setUnitSheetState(unitSheetState === 2 ? 1 : 2)}
                    aria-label={unitSheetState === 2 ? 'Collapse details' : 'Expand details'}
                  >
                    {unitSheetState === 2 ? '▾' : '▲'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-touch"
                    style={{ minWidth: 40, minHeight: 40 }}
                    onClick={() => {
                      setSelectedUnitId(null);
                      setUnitSheetState(0);
                    }}
                    aria-label="Dismiss unit sheet"
                  >
                    ×
                  </button>
                </div>

                {unitSheetState === 2 && (
                  <div className="sheet-body-scroll scroll-y" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {selectedTwoDriveMasked ? (
                      <>
                        <div className="goddess-passive-desc">
                          Concealed by Satya&apos;s TwoDrive sync shield. Pay 1 Hype to reveal identity and stats.
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {revealEnemyBtn}
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          <span className="pill pill-indigo">
                            {normalizeUnitClassLabel(selectedUnit.tier, selectedUnit.unitClass)}
                          </span>
                          <span
                            className="pill pill-flat"
                            title={selectedTileType === 'exchange_point' ? exchangePointTooltip : undefined}
                          >
                            {selectedTileDef?.in_world_name.split('/')[0] ?? selectedTileType}
                          </span>
                          {selectedUnit.algorithmAtkStacks > 0 && (
                            <span className="passive-chip is-active tnum" data-testid="unit-algorithm-badge">
                              ALG +{selectedUnit.algorithmAtkStacks}/-{selectedUnit.algorithmDefStacks}
                            </span>
                          )}
                          {selectedHgChip}
                          {selectedCoverChip}
                          {selectedEffStats?.rageBaited && (
                            <span className="passive-chip is-warn">RAGE BAIT</span>
                          )}
                          {isUnitFrozen(selectedUnit) && (
                            <span className="passive-chip is-warn">FROZEN</span>
                          )}
                          {isUnitStunned(selectedUnit) && (
                            <span className="passive-chip is-warn" data-testid="unit-stunned-badge">STUNNED</span>
                          )}
                          {selectedUnit.traits.map((t, i) => (
                            <span key={i} className="pill pill-hype">{t}</span>
                          ))}
                        </div>
                        {selectedEffStats && selectedEffStats.modifiers.length > 0 && (
                          <div className="font-mono text-secondary" style={{ fontSize: 10 }}>
                            Active: {selectedEffStats.modifiers.join(' · ')}
                          </div>
                        )}
                        {selectedUnitPassive && (
                          <div className="goddess-passive-desc">
                            <strong className="text-primary">{selectedUnitPassive.name}:</strong>{' '}
                            {selectedUnitPassive.description}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {renderSelectedUnitSkillBtn(selectedUnit)}
                          {demolishBtnEl}
                          {revealEnemyBtn}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </main>

        <nav className="mobile-thumb-dock" aria-label="Mobile Controls">
          <button
            type="button"
            className={`mobile-dock-btn ${activeDrawer === 'goddess' ? 'active' : ''}`}
            onClick={() => openDrawer('goddess')}
          >
            <IconBolt size={16} />
            <span>God</span>
          </button>
          <button
            type="button"
            className={`mobile-dock-btn ${activeDrawer === 'log' ? 'active' : ''}`}
            onClick={() => openDrawer('log')}
          >
            <IconLog size={16} />
            <span>Log</span>
          </button>
          <button
            type="button"
            className={`mobile-dock-btn ${activeDrawer === 'legend' ? 'active' : ''}`}
            onClick={() => openDrawer('legend')}
          >
            <IconPalette size={16} />
            <span>Key</span>
          </button>
          <button
            type="button"
            className="mobile-dock-btn"
            onClick={() =>
              setCameraPreset(
                cameraPreset === 'orbit_2_5d'
                  ? 'top_down'
                  : cameraPreset === 'top_down'
                    ? 'eye_level'
                    : 'orbit_2_5d'
              )
            }
          >
            <IconCamera size={16} />
            <span>Cam</span>
          </button>
          <button
            type="button"
            className="btn btn-endturn mobile-dock-endturn"
            disabled={!isMyTurn || gameState.phase !== 'PLAYING'}
            onClick={triggerEndTurn}
          >
            {aiThinking ? 'AI…' : 'END'}
          </button>
        </nav>

        {/* Mutually Exclusive Mobile Drawers */}
        {activeDrawer && activeDrawer !== 'settings' && (
          <div
            className="mobile-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={
              activeDrawer === 'goddess'
                ? 'Goddess and Skills'
                : activeDrawer === 'log'
                  ? 'Battle Log'
                  : 'Unit and Terrain Legend'
            }
            onClick={(e) => {
              if (e.target === e.currentTarget) closeAllDrawers();
            }}
          >
            <div className="mobile-drawer-panel">
              <div className="drawer-header">
                <span className="drawer-title">
                  {activeDrawer === 'goddess'
                    ? 'Goddess & Skills'
                    : activeDrawer === 'log'
                      ? 'Battle Log'
                      : 'Unit & Terrain Legend'}
                </span>
                <button type="button" className="drawer-close-btn" onClick={closeAllDrawers} aria-label="Close drawer">
                  ×
                </button>
              </div>
              <div className="drawer-body scroll-y">
                {activeDrawer === 'goddess'
                  ? renderGoddessContent()
                  : activeDrawer === 'log'
                    ? renderLogContent()
                    : renderLegendContent()}
              </div>
            </div>
          </div>
        )}

        {showForecastCard && activeForecast && selectedUnit && forecastDefender && (
          <CombatForecastCard
            forecast={activeForecast}
            attacker={selectedUnit}
            defender={forecastDefender}
            anchorPos={hoveredScreenPos}
            saviorWillTrigger={forecastSaviorWillTrigger}
            defenderMasked={forecastDefenderMasked}
          />
        )}
        {demolishForecastCardEl}
      </div>
    );
  }

  // =========================================================================
  // DESKTOP COMMAND COCKPIT (.is-desktop >= 1024px)
  // =========================================================================
  return (
    <div className={`match-shell ${rightRailOpen ? '' : 'right-collapsed'}`}>
      {/* Top Bar (46px fixed, 0px overflow) */}
      <header className="hud-top" role="banner">
        <div className="hud-top-left">
          <div className={`hud-turn-badge tnum ${activePlayer === 'p1' ? 'hud-turn-badge--p1' : 'hud-turn-badge--p2'}`}>
            <span>{activePlayer === 'p1' ? '▲ P1' : '▼ P2'}</span>
            <span>T{String(gameState.turnNumber).padStart(2, '0')}</span>
          </div>
          <div className={`hud-round-pill tnum ${gameState.closingBellActive ? 'is-bell' : ''}`}>
            <span>
              R{String(gameState.round).padStart(2, '0')}/{gameState.roundCap}
            </span>
            <span>·</span>
            <span>
              {gameState.closingBellActive
                ? `BELL ${roundRemainingBell}L`
                : `BELL R${gameState.closingBellStartRound}`}
            </span>
          </div>
          <div className="hud-cp-strip tnum">
            <span className={`hud-cp-chip ${isAlphaMatch && gameState.monetizedFlank === 0 ? 'is-monetized' : ''}`}>
              W:{activePs.flankCp[0]}
            </span>
            <span className={`hud-cp-chip ${isAlphaMatch && gameState.monetizedFlank === 1 ? 'is-monetized' : ''}`}>
              C:{activePs.flankCp[1]}
            </span>
            <span className={`hud-cp-chip ${isAlphaMatch && gameState.monetizedFlank === 2 ? 'is-monetized' : ''}`}>
              E:{activePs.flankCp[2]}
            </span>
          </div>
          <div className="hud-exchange-pill tnum" title={exchangePointTooltip}>
            <span>$ {p1Ex}-{p2Ex}</span>
          </div>
          <button
            type="button"
            className={`hud-hype-pill tnum ${hypeReady ? 'is-ready' : ''} ${commandGoddess?.isHyperscale ? 'is-hyper' : ''}`}
            data-testid="hud-hype-counter"
            title={`Your Hype: ${commandPs.hype}/12 · Opponent Hype: ${oppPs.hype}/12`}
            onClick={() => {
              if (canHyperscaleNow) {
                triggerHyperscale();
              } else {
                pushToast(
                  commandGoddess?.isHyperscale
                    ? `Hyperscale Active · Hype ${commandPs.hype}/12 (reverts at 0H)`
                    : `Hype ${commandPs.hype}/12 — reach 10H to trigger Hyperscale Form`,
                  'info'
                );
              }
            }}
          >
            <span>HYPE {commandPs.hype}/12</span>
            <span className="hud-hype-bar" aria-hidden="true">
              <span
                className="hud-hype-bar-fill"
                style={{ width: `${Math.min(100, (commandPs.hype / 12) * 100)}%` }}
              />
            </span>
            {commandGoddess?.isHyperscale ? (
              <span className="hud-hype-badge">HYPER</span>
            ) : hypeReady ? (
              <span className="hud-hype-badge">READY</span>
            ) : null}
          </button>
          <span className="hud-opp-hype tnum" title={`Opponent Hype: ${oppPs.hype}/12`}>
            OPP {oppPs.hype}H
          </span>
          {aiThinking && <span className="pill pill-indigo">AI…</span>}
        </div>

        <div className="hud-top-right">
          <div className="cam-segment" role="group" aria-label="Camera preset">
            <button
              type="button"
              className={`cam-btn ${cameraPreset === 'top_down' ? 'active' : ''}`}
              onClick={() => setCameraPreset('top_down')}
              title="Top-Down (1)"
            >
              1<span className="cam-label-full">:Top</span>
            </button>
            <button
              type="button"
              className={`cam-btn ${cameraPreset === 'orbit_2_5d' ? 'active' : ''}`}
              onClick={() => setCameraPreset('orbit_2_5d')}
              title="2.5D Orbit (2)"
            >
              2<span className="cam-label-full">:2.5D</span>
            </button>
            <button
              type="button"
              className={`cam-btn ${cameraPreset === 'eye_level' ? 'active' : ''}`}
              onClick={() => setCameraPreset('eye_level')}
              title="Eye-Level (3)"
            >
              3<span className="cam-label-full">:Eye</span>
            </button>
          </div>

          <button
            type="button"
            className="hud-icon-btn"
            onClick={toggleMute}
            aria-label={audioMuted ? 'Unmute' : 'Mute'}
            title="Mute (M)"
          >
            {audioMuted ? <IconSoundOff size={15} /> : <IconSoundOn size={15} />}
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={cycleUiMode}
            title="UI Responsive Mode Override"
          >
            <span className="hud-ui-label">UI:</span>
            {prefs.uiModeOverride === 'auto' ? 'Auto' : prefs.uiModeOverride === 'mobile' ? 'Mob' : 'Desk'}
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={() => setHelpOpen(true)}
            aria-label="Help"
            title="Help (?)"
          >
            ?
          </button>
          <button
            type="button"
            className={`hud-icon-btn ${rightRailOpen ? 'active' : ''}`}
            onClick={() => setRightRailOpen(!rightRailOpen)}
            aria-label="Toggle Right Rail"
            title="Toggle Intel Rail"
          >
            <IconSidebar size={15} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={() => openDrawer('settings')}
            aria-label="Settings"
            title="Settings"
          >
            <IconGear size={15} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={leaveMatchToTitle}
            title="Return to Title"
          >
            Menu
          </button>
        </div>
      </header>

      {/* Left Command Rail */}
      <aside className="hud-left-rail" aria-label="Command Rail">
        {renderGoddessContent()}
      </aside>

      {/* Center Stage */}
      <main className="hud-center-stage" aria-label="Tactical Board">
        <div
          className="board-canvas-wrap"
          onPointerLeave={() => setHoveredTile(null, null)}
        >
          {boardCanvasEl}
          {boardTopOverlays}
        </div>

        {/* Collapsible Unit Inspector Dock (#unit-dock: 78px exp / 28px col, 0px overflow) */}
        <section
          id="unit-dock"
          className={unitDockCollapsed ? 'is-collapsed' : ''}
          aria-label="Selected Unit Inspector"
        >
          {unitDockCollapsed ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minWidth: 0 }}>
              {selectedUnit ? (
                selectedTwoDriveMasked ? (
                  <>
                    <UnitSwatch unitClass="Soldier" size="sm" />
                    <strong className="font-display" style={{ fontSize: 'var(--type-ui)' }}>TwoDrive Syncing...</strong>
                    <span className="font-mono tnum text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
                      HP ?/?
                    </span>
                  </>
                ) : (
                  <>
                    <UnitSwatch unitClass={selectedUnit.unitClass} size="sm" />
                    <strong className="font-display" style={{ fontSize: 'var(--type-ui)' }}>{selectedUnit.name}</strong>
                    <span className="font-mono tnum text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
                      HP {selectedUnit.hp}/{selectedUnit.maxHp}
                    </span>
                  </>
                )
              ) : (
                <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                  UNIT DOCK — Hover or click any unit to inspect
                </span>
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ marginLeft: 'auto', minHeight: 22 }}
                onClick={() => setUnitDockCollapsed(false)}
              >
                ▴ Expand
              </button>
            </div>
          ) : selectedUnit ? (
            selectedTwoDriveMasked ? (
              <>
                <div className="dock-portrait">
                  <UnitSwatch unitClass="Soldier" size="lg" />
                </div>
                <div className="dock-main">
                  <div className="dock-header-row">
                    <UnitSwatch unitClass="Soldier" size="sm" colorblind={prefs.colorblindAssist} />
                    <span className="dock-unit-name">TwoDrive Syncing...</span>
                    <TeamBadge owner={selectedUnit.owner} compact />
                    <span className="pill pill-hype">ENCRYPTED</span>
                  </div>
                  <div className="dock-stats-row tnum">
                    <span className="dock-stat-chip">
                      HP ?/? · Stats hidden by TwoDrive (Pay 1 Hype to reveal)
                    </span>
                  </div>
                </div>
                <div className="dock-actions">
                  {revealEnemyBtn}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setUnitDockCollapsed(true)}
                    aria-label="Collapse unit dock"
                    title="Collapse dock"
                  >
                    ▾
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="dock-portrait">
                  {selectedPortraitUrl ? (
                    <img
                      src={selectedPortraitUrl}
                      alt={selectedUnit.name}
                    />
                  ) : (
                    <UnitSwatch unitClass={selectedUnit.unitClass} size="lg" />
                  )}
                </div>
                <div className="dock-main">
                  <div className="dock-header-row">
                    <UnitSwatch unitClass={selectedUnit.unitClass} size="sm" colorblind={prefs.colorblindAssist} />
                    <span className="dock-unit-name">{selectedUnit.name}</span>
                    <TeamBadge owner={selectedUnit.owner} compact />
                    <span className="pill pill-indigo">
                      {normalizeUnitClassLabel(selectedUnit.tier, selectedUnit.unitClass)}
                    </span>
                    {selectedUnit.baseModels > 1 && selectedModelInfo && (
                      <span
                        className={`pill tnum ${selectedModelInfo.models < selectedUnit.baseModels ? 'pill-warn' : 'pill-bull'}`}
                        data-testid="unit-models-pill"
                      >
                        MODELS {selectedModelInfo.models}/{selectedUnit.baseModels} ({formatSquadAtkPct(selectedModelInfo.atkMultiplier)} ATK)
                      </span>
                    )}
                    {selectedGoddessMarket && (
                      <span
                        className={`pill tnum ${selectedGoddessMarket.cls}`}
                        data-testid="unit-market-pill"
                        title={selectedGoddessMarket.title}
                      >
                        {selectedGoddessMarket.label}
                      </span>
                    )}
                    <span
                      className="pill pill-flat"
                      title={selectedTileType === 'exchange_point' ? exchangePointTooltip : undefined}
                    >
                      {selectedTileDef?.in_world_name.split('/')[0] ?? selectedTileType}
                    </span>
                    {selectedUnitPassive && (
                      <span
                        className="passive-chip is-hype"
                        title={`${selectedUnitPassive.name}: ${selectedUnitPassive.description}`}
                      >
                        {selectedUnitPassive.name}
                      </span>
                    )}
                  </div>
                  <div
                    className="dock-stats-row tnum"
                    title={selectedEffStats?.modifiers.join(' · ') || undefined}
                  >
                    <span className="dock-stat-chip">
                      HP <strong className="text-primary">{selectedUnit.hp}/{selectedUnit.maxHp}</strong>
                    </span>
                    <span className="dock-stat-chip" data-testid="dock-stat-atk">
                      ATK {renderStatValue(selectedUnit.atk, selectedEffStats?.atk ?? selectedUnit.atk)}
                    </span>
                    <span className="dock-stat-chip" data-testid="dock-stat-def">
                      DEF {renderStatValue(selectedUnit.def, selectedEffStats?.def ?? selectedUnit.def)}
                    </span>
                    <span className="dock-stat-chip" data-testid="dock-stat-mov">
                      MOV {renderStatValue(selectedUnit.mov, selectedEffMov ?? selectedUnit.mov)}
                    </span>
                    <span className="dock-stat-chip">
                      RNG <strong>{selectedEffRange?.min ?? selectedUnit.rangeMin}-{selectedEffRange?.max ?? selectedUnit.rangeMax}</strong>
                      {(selectedEffRange?.highGroundBonusRange ?? 0) > 0 && (
                        <span className="stat-delta-up"> (+{selectedEffRange!.highGroundBonusRange})</span>
                      )}
                    </span>
                    {selectedUnit.algorithmAtkStacks > 0 && (
                      <span className="passive-chip is-active" data-testid="unit-algorithm-badge">
                        ALG +{selectedUnit.algorithmAtkStacks}/-{selectedUnit.algorithmDefStacks}
                      </span>
                    )}
                    {selectedHgChip}
                    {selectedCoverChip}
                    {selectedEffStats?.rageBaited && (
                      <span className="passive-chip is-warn">RAGE BAIT</span>
                    )}
                    {isUnitFrozen(selectedUnit) && (
                      <span className="passive-chip is-warn">FROZEN</span>
                    )}
                    {isUnitStunned(selectedUnit) && (
                      <span className="passive-chip is-warn" data-testid="unit-stunned-badge">STUNNED</span>
                    )}
                    {selectedUnit.traits.slice(0, 2).map((tr, i) => (
                      <span key={i} className="pill pill-hype">
                        {tr}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="dock-actions">
                  {renderSelectedUnitSkillBtn(selectedUnit)}
                  {demolishBtnEl}
                  {revealEnemyBtn}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setUnitDockCollapsed(true)}
                    aria-label="Collapse unit dock"
                    title="Collapse dock"
                  >
                    ▾
                  </button>
                </div>
              </>
            )
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', minWidth: 0, gap: 8 }}>
              <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Select a unit to inspect stats, movement range, skills, and zero-click combat forecasts.
              </span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setUnitDockCollapsed(true)}
                aria-label="Collapse unit dock"
                title="Collapse dock"
              >
                ▾
              </button>
            </div>
          )}
        </section>
      </main>

      {/* Right Intel Rail (collapsible) */}
      <aside className="hud-right-rail" aria-label="Battle Intel">
        <div className="rail-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={rightRailTab === 'log'}
            className={`rail-tab ${rightRailTab === 'log' ? 'active' : ''}`}
            onClick={() => setRightRailTab('log')}
          >
            Battle Log
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightRailTab === 'legend'}
            className={`rail-tab ${rightRailTab === 'legend' ? 'active' : ''}`}
            onClick={() => setRightRailTab('legend')}
          >
            Legend (L)
          </button>
        </div>

        <div className="rail-content scroll-y" role="tabpanel">
          {rightRailTab === 'log' ? renderLogContent() : renderLegendContent()}
        </div>

        <div className="rail-footer-cta">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!canUndo}
            title={undoTooltip}
            onClick={triggerUndoMove}
          >
            Undo Move (U)
          </button>
          <button
            type="button"
            className="btn btn-endturn btn-lg"
            style={{ width: '100%', minHeight: 40 }}
            disabled={!isMyTurn || gameState.phase !== 'PLAYING'}
            onClick={triggerEndTurn}
          >
            {aiThinking ? 'AI TURN…' : 'END TURN'}
          </button>
        </div>
      </aside>

      {/* Bottom Live Ticker Ribbon */}
      <div className="hud-ticker-slot">
        <TickerRibbon
          marketState={gameState.lockedMarketState}
          isStale={marketFeed?.isStale}
          isFallback={marketFeed?.isFallback}
          fogOfWarActive={gameState.rules.fogOfWarActive}
          placement="bottom"
          locked
        />
      </div>

      {/* Zero-Click Combat Forecast Card */}
      {showForecastCard && activeForecast && selectedUnit && forecastDefender && (
        <CombatForecastCard
          forecast={activeForecast}
          attacker={selectedUnit}
          defender={forecastDefender}
          anchorPos={hoveredScreenPos}
          saviorWillTrigger={forecastSaviorWillTrigger}
          defenderMasked={forecastDefenderMasked}
        />
      )}
      {demolishForecastCardEl}
    </div>
  );
};
