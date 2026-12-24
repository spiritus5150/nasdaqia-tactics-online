import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { getSquadModelInfo } from '../../core/combat';
import { FACTION_TO_KEY, type TileType, type UnitClass } from '../../core/types';
import { audioEngine } from '../../audio/AudioEngine';
import {
  isBattleImageDecoded,
  preloadAndDecodeImages,
  resolveBattleAsset,
} from './spritePreload';
import type {
  BattleClashData,
  BattleClashModalProps,
  BattleWeaponClass,
} from './types';
import './battle.css';

type ClashPhase = 'loading' | 'enter' | 'windup' | 'impact' | 'drain' | 'hold' | 'exit';

const UNIT_BASE_HEX: Readonly<Record<UnitClass, string>> = {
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

interface TerrainStyle {
  label: string;
  accent: string;
  tint: string;
  defaultDef: number;
}

const TERRAIN_STYLES: Readonly<Record<TileType, TerrainStyle>> = {
  plain: { label: 'Campus Plaza', accent: '#64748b', tint: 'rgba(71, 85, 105, 0.22)', defaultDef: 0 },
  road: { label: 'Express Lane', accent: '#38bdf8', tint: 'rgba(56, 189, 248, 0.16)', defaultDef: 0 },
  grove: { label: 'Campus Park', accent: '#34d399', tint: 'rgba(45, 106, 79, 0.34)', defaultDef: 1 },
  rubble: { label: 'Server Wreckage', accent: '#94a3b8', tint: 'rgba(60, 68, 84, 0.38)', defaultDef: 2 },
  river: { label: 'Cooling Moat', accent: '#22d3ee', tint: 'rgba(14, 74, 109, 0.4)', defaultDef: 0 },
  bridge: { label: 'Fiber Crossing', accent: '#cbd5e1', tint: 'rgba(71, 85, 105, 0.28)', defaultDef: 0 },
  exchange_point: { label: 'Trading Floor', accent: '#f59e0b', tint: 'rgba(245, 158, 11, 0.24)', defaultDef: 0 },
  wall: { label: 'Vault Pillar', accent: '#64748b', tint: 'rgba(30, 36, 48, 0.4)', defaultDef: 0 },
  high_ground: { label: 'High Ground', accent: '#7dd3fc', tint: 'rgba(51, 65, 85, 0.36)', defaultDef: 1 },
  flank_border: { label: 'Flank Border', accent: '#f59e0b', tint: 'rgba(245, 158, 11, 0.22)', defaultDef: 0 },
  hazard_cable_pit: { label: 'Cable Pit', accent: '#14b8a6', tint: 'rgba(39, 39, 42, 0.42)', defaultDef: -1 },
  hazard_server_vent: { label: 'Server Vent', accent: '#ea580c', tint: 'rgba(154, 52, 18, 0.3)', defaultDef: 0 },
  hazard_litigation: { label: 'Litigation Zone', accent: '#eab308', tint: 'rgba(63, 60, 54, 0.38)', defaultDef: 0 },
  hazard_construction: { label: 'Construction', accent: '#d97706', tint: 'rgba(59, 59, 59, 0.36)', defaultDef: 1 },
  hazard_volatility_rift: { label: 'Volatility Rift', accent: '#ff5277', tint: 'rgba(30, 27, 46, 0.48)', defaultDef: -1 },
};

function inferWeaponClass(data: BattleClashData): BattleWeaponClass {
  if (data.weaponClass) return data.weaponClass;
  if (data.attacker.unitClass === 'Siege') return 'siege';
  if (data.armorPiercing || data.attacker.traits?.some((t) => /armor[- ]?pierc/i.test(t))) {
    return 'armor_piercing';
  }
  if (
    data.attacker.unitClass === 'Long Distance' ||
    (data.distance !== undefined && data.distance >= 2)
  ) {
    return 'ranged';
  }
  return 'melee';
}

function detectReducedMotion(propValue?: boolean): boolean {
  if (propValue) return true;
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.reducedMotion === 'true') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function safePlaySfx(cueId: string, volume?: number): void {
  try {
    audioEngine.playSfx(cueId, volume !== undefined ? { volume } : undefined);
  } catch {
    // Graceful no-op in headless/test environments without Web Audio.
  }
}

function getModTone(label: string): 'gold' | 'danger' | 'cyan' | 'neutral' {
  if (/crit|bell|chg|brav|true/i.test(label)) return 'gold';
  if (/lethal|ko|down|pen|−|-/i.test(label)) return 'danger';
  if (/ap|shield|high|cover|prec/i.test(label)) return 'cyan';
  return 'neutral';
}

function unitInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || '??';
}

function getClashPreloadList(current: BattleClashData): Array<string | null | undefined> {
  return [
    current.attacker.idleSprite,
    current.attacker.attackSprite,
    current.defender.idleSprite,
    current.defender.reactionSprite,
    current.defender.afterIdleSprite,
    current.defender.afterReactionSprite,
  ];
}

export function BattleClashModal(props: BattleClashModalProps) {
  const { data } = props;
  if (!data) return null;
  const clashKey =
    data.id ??
    `${data.attacker.id}:${data.defender.id}:${data.defender.hpBefore}:${data.defender.hpAfter}:${data.damage}:${data.isCrit}`;
  return <BattleClashModalInner key={clashKey} {...props} data={data} clashKey={clashKey} />;
}

function BattleClashModalInner({
  data,
  clashKey,
  speed = 'normal',
  reducedMotion,
  onComplete,
  onSkip,
}: BattleClashModalProps & { data: BattleClashData; clashKey: string }) {
  const initialWarm = useMemo(
    () => getClashPreloadList(data).every((rel) => isBattleImageDecoded(rel)),
    [data]
  );

  const [phase, setPhase] = useState<ClashPhase>(() => (initialWarm ? 'enter' : 'loading'));
  const [showLoadingHint, setShowLoadingHint] = useState(false);
  const [displayedHp, setDisplayedHp] = useState<number>(data.defender.hpBefore);
  const [barHp, setBarHp] = useState<number>(data.defender.hpBefore);
  const [saviorTriggeredUi, setSaviorTriggeredUi] = useState(false);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const doneRef = useRef(false);
  const mountedAtRef = useRef<number>(0);
  const startMsRef = useRef<number>(0);
  const timersRef = useRef<number[]>([]);
  const rafRef = useRef<number | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onSkipRef = useRef(onSkip);
  onSkipRef.current = onSkip;

  const isReduced = detectReducedMotion(reducedMotion);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const finish = useCallback(
    (skipped: boolean) => {
      if (doneRef.current) return;
      doneRef.current = true;
      clearTimers();
      if (skipped) onSkipRef.current?.();
      onCompleteRef.current();
    },
    [clearTimers]
  );

  const handleUserSkip = useCallback(() => {
    if (!isReduced) {
      const now = performance.now();
      if (
        (mountedAtRef.current > 0 && now - mountedAtRef.current < 300) ||
        (startMsRef.current > 0 && now - startMsRef.current < 250)
      ) {
        return;
      }
    }
    finish(true);
  }, [isReduced, finish]);

  // Choreography timeline synced to docs/AAA_UI_DESIGN_SYSTEM.md §4.2
  // Strictly gated behind preloading & decoding all combatant sprites + backdrop first!
  useEffect(() => {
    const current = dataRef.current;
    if (!current || !clashKey) return;
    let cancelled = false;
    doneRef.current = false;
    mountedAtRef.current = performance.now();
    startMsRef.current = 0;
    setFailedUrls(new Set());
    setDisplayedHp(current.defender.hpBefore);
    setBarHp(current.defender.hpBefore);
    setSaviorTriggeredUi(false);
    setShowLoadingHint(false);

    if (speed === 'skip') {
      finish(false);
      return;
    }

    const preloadList = getClashPreloadList(current);
    const alreadyWarm = preloadList.every((rel) => isBattleImageDecoded(rel));
    if (!alreadyWarm) {
      setPhase('loading');
      timersRef.current.push(
        window.setTimeout(() => {
          if (!cancelled && !doneRef.current) setShowLoadingHint(true);
        }, 120)
      );
    }

    const startChoreography = () => {
      if (cancelled || doneRef.current) return;
      clearTimers();
      setShowLoadingHint(false);
      startMsRef.current = performance.now();

      const scale = isReduced ? 0.3 : speed === 'fast' ? 0.55 : 1;
      const t = (ms: number) => Math.max(20, Math.round(ms * scale));

      const weapon = inferWeaponClass(current);
      const hasPostHeal = Boolean(
        current.isHit && current.postHitHeal && current.postHitHeal.amount > 0
      );
      const drainTargetHp = hasPostHeal
        ? current.postHitHeal!.hpPostDamage
        : current.defender.hpAfter;

      const modelsBefore = getSquadModelInfo({
        hp: current.defender.hpBefore,
        maxHp: current.defender.maxHp,
        baseModels: current.defender.baseModels,
      }).models;
      const modelsAfter = getSquadModelInfo({
        hp: drainTargetHp,
        maxHp: current.defender.maxHp,
        baseModels: current.defender.baseModels,
      }).models;

      const windupAt = t(120);
      const impactAt = t(320);
      const drainAt = t(current.isCrit && current.isHit ? 500 : 440);
      const saviorAt = t(current.isCrit ? 820 : 720);
      const holdAt = hasPostHeal
        ? t(current.isCrit ? 1240 : 1140)
        : t(current.isCrit && current.isHit ? 860 : 760);
      const exitAt = hasPostHeal
        ? t(current.isCrit ? 1620 : 1420)
        : t(current.isCrit && current.isHit ? 1240 : 1000);
      const endAt = hasPostHeal
        ? Math.max(exitAt + 60, isReduced ? 420 : t(current.isCrit ? 1760 : 1540))
        : Math.max(exitAt + 60, isReduced ? 360 : t(current.isCrit && current.isHit ? 1380 : 1100));

      setPhase('enter');
      safePlaySfx('sfx_ui_click', 0.45);

      const schedule = (delay: number, fn: () => void) => {
        timersRef.current.push(window.setTimeout(fn, delay));
      };

      const tweenHp = (from: number, to: number, durMs: number) => {
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        const duration = Math.max(80, durMs);
        const start = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / duration);
          const eased = 1 - Math.pow(1 - p, 3);
          setDisplayedHp(Math.round(from + (to - from) * eased));
          if (p < 1) {
            rafRef.current = window.requestAnimationFrame(tick);
          } else {
            rafRef.current = null;
          }
        };
        rafRef.current = window.requestAnimationFrame(tick);
      };

      schedule(windupAt, () => setPhase('windup'));

      schedule(impactAt, () => {
        setPhase('impact');
        if (weapon === 'siege') safePlaySfx('sfx_atk_siege');
        else if (weapon === 'ranged' || (weapon === 'armor_piercing' && (current.distance ?? 1) >= 2)) {
          safePlaySfx('sfx_atk_ranged');
        } else {
          safePlaySfx('sfx_atk_melee');
        }

        if (!current.isHit) {
          safePlaySfx('sfx_hit_miss');
        } else if (current.isCrit) {
          safePlaySfx('sfx_hit_crit');
        } else if (current.shieldMitigated) {
          safePlaySfx('sfx_shield_block');
        }
      });

      schedule(drainAt, () => {
        setPhase('drain');
        setBarHp(drainTargetHp);
        if (current.isHit && modelsAfter < modelsBefore && !current.isLethal) {
          safePlaySfx('sfx_model_ko');
        }

        // Smooth tabular-nums HP counter tween downward to post-damage HP first
        tweenHp(current.defender.hpBefore, drainTargetHp, t(260));
      });

      if (hasPostHeal && current.postHitHeal) {
        schedule(saviorAt, () => {
          setSaviorTriggeredUi(true);
          safePlaySfx('sfx_skill_buff_heal');
          setBarHp(current.defender.hpAfter);
          tweenHp(drainTargetHp, current.defender.hpAfter, t(280));
        });
      }

      schedule(holdAt, () => {
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        setDisplayedHp(current.defender.hpAfter);
        setBarHp(current.defender.hpAfter);
        setPhase('hold');
        if (current.isLethal && current.isHit) {
          safePlaySfx('sfx_unit_defeat');
        }
      });

      schedule(exitAt, () => setPhase('exit'));
      schedule(endAt, () => finish(false));
    };

    if (alreadyWarm) {
      startChoreography();
    } else {
      void preloadAndDecodeImages(preloadList, 1200).then(() => {
        if (!cancelled && !doneRef.current) {
          startChoreography();
        }
      });
    }

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [clashKey, speed, isReduced, finish, clearTimers]);

  // Keyboard skip (Space / Enter / Esc)
  useEffect(() => {
    if (!clashKey || speed === 'skip') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleUserSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [clashKey, speed, handleUserSkip]);

  if (!data || speed === 'skip') return null;

  const weapon = inferWeaponClass(data);
  const factionKey = FACTION_TO_KEY[data.attacker.faction];
  const terrain = TERRAIN_STYLES[data.terrainType] ?? TERRAIN_STYLES.plain;
  const terrainDef = data.terrainDefBonus ?? terrain.defaultDef;
  const backdropRel =
    data.mapBackdrop ??
    (data.mapId ? `assets/maps/${data.mapId}_${data.isNight ? 'night' : 'day'}.webp` : null);
  const backdropUrl = backdropRel ? resolveBattleAsset(backdropRel) : null;

  const atkIdleUrl = data.attacker.idleSprite ? resolveBattleAsset(data.attacker.idleSprite) : null;
  const atkActionUrl = data.attacker.attackSprite ? resolveBattleAsset(data.attacker.attackSprite) : null;
  const defIdleUrl = data.defender.idleSprite ? resolveBattleAsset(data.defender.idleSprite) : null;
  const defReactionUrl = data.defender.reactionSprite ? resolveBattleAsset(data.defender.reactionSprite) : null;
  const defAfterIdleUrl = data.defender.afterIdleSprite
    ? resolveBattleAsset(data.defender.afterIdleSprite)
    : null;
  const defAfterReactionUrl = data.defender.afterReactionSprite
    ? resolveBattleAsset(data.defender.afterReactionSprite)
    : null;

  const atkUseAction =
    Boolean(atkActionUrl && !failedUrls.has(atkActionUrl)) &&
    (phase === 'windup' || phase === 'impact' || phase === 'drain');
  const atkHasIdle = Boolean(atkIdleUrl && !failedUrls.has(atkIdleUrl));
  const atkHasAction = Boolean(atkActionUrl && !failedUrls.has(atkActionUrl) && atkActionUrl !== atkIdleUrl);
  const atkHasAny = atkHasIdle || atkHasAction;

  const atkModelInfo = getSquadModelInfo({
    hp: data.attacker.hpBefore,
    maxHp: data.attacker.maxHp,
    baseModels: data.attacker.baseModels,
  });
  const atkModels = atkModelInfo.models;
  const atkMult = data.attacker.atkMultiplier ?? atkModelInfo.atkMultiplier;
  const atkPct = Math.round(atkMult * 100);
  const atkRawVal = data.attacker.effectiveAtk ?? data.attacker.atk;
  const atkDisplay =
    atkRawVal !== undefined
      ? Number.isInteger(atkRawVal)
        ? String(atkRawVal)
        : atkRawVal.toFixed(1)
      : null;
  const atkPowerTone: 'full' | 'degraded' | 'critical' =
    atkPct <= 35 ? 'critical' : atkPct < 100 ? 'degraded' : 'full';

  const defBeforeInfo = getSquadModelInfo({
    hp: data.defender.hpBefore,
    maxHp: data.defender.maxHp,
    baseModels: data.defender.baseModels,
  });
  const defAfterInfo = getSquadModelInfo({
    hp: data.defender.hpAfter,
    maxHp: data.defender.maxHp,
    baseModels: data.defender.baseModels,
  });
  const defModelsBefore = defBeforeInfo.models;
  const defModelsAfter = defAfterInfo.models;
  const defAfterPct = Math.round(defAfterInfo.atkMultiplier * 100);
  const isPostHitPhase = phase === 'drain' || phase === 'hold' || phase === 'exit';
  const defModelsNow = isPostHitPhase ? defModelsAfter : defModelsBefore;
  const droppedModelCount =
    data.isHit && !data.isLethal ? Math.max(0, defModelsBefore - defModelsAfter) : 0;
  const isPostDropPhase = droppedModelCount > 0 && isPostHitPhase;

  const isUrlReady = (url: string | null): url is string => Boolean(url && !failedUrls.has(url));
  const pickFirstReady = (candidates: Array<string | null>): string | null => {
    for (const c of candidates) {
      if (isUrlReady(c)) return c;
    }
    return null;
  };

  let defActiveUrl: string | null = null;
  if (!data.isHit) {
    defActiveUrl = pickFirstReady([defIdleUrl, defReactionUrl]);
  } else if (isPostDropPhase) {
    if (phase === 'drain') {
      defActiveUrl = pickFirstReady([defAfterReactionUrl, defAfterIdleUrl, defReactionUrl, defIdleUrl]);
    } else {
      defActiveUrl = pickFirstReady([defAfterIdleUrl, defIdleUrl, defAfterReactionUrl, defReactionUrl]);
    }
  } else if (phase === 'impact' || phase === 'drain' || phase === 'hold') {
    defActiveUrl = pickFirstReady([defReactionUrl, defIdleUrl]);
  } else {
    defActiveUrl = pickFirstReady([defIdleUrl, defReactionUrl]);
  }

  const defUniqueSprites: Array<{ url: string; alt: string }> = [];
  const seenDefUrls = new Set<string>();
  const addDefSprite = (url: string | null, alt: string) => {
    if (!isUrlReady(url) || seenDefUrls.has(url)) return;
    seenDefUrls.add(url);
    defUniqueSprites.push({ url, alt });
  };
  addDefSprite(defIdleUrl, data.defender.name);
  addDefSprite(defReactionUrl, `${data.defender.name} reaction`);
  addDefSprite(defAfterIdleUrl, `${data.defender.name} damaged`);
  addDefSprite(defAfterReactionUrl, `${data.defender.name} damaged reaction`);
  const defHasAny = defUniqueSprites.length > 0;
  const defDropGhostUrl = isPostDropPhase
    ? pickFirstReady([defReactionUrl, defIdleUrl])
    : null;

  const showImpactFx = phase === 'impact' || phase === 'drain';
  const showDamagePopup = phase === 'drain' || phase === 'hold' || phase === 'exit';
  const showLethalStamp = data.isLethal && data.isHit && (phase === 'hold' || phase === 'exit');

  const chips: string[] = [...(data.modifiers ?? [])];
  if (data.armorPiercing && !chips.some((c) => /ap/i.test(c))) chips.unshift('AP 50%');
  if (data.shieldMitigated && !chips.some((c) => /shield/i.test(c))) chips.push('SHIELD -25%');
  if (data.isTrueDamage && !chips.some((c) => /true/i.test(c))) chips.push('TRUE DMG');
  if (data.closingBellActive && !chips.some((c) => /bell/i.test(c))) chips.push('BELL +1');

  const frameStyle = {
    '--bt-terrain-accent': terrain.accent,
    '--bt-terrain-tint': terrain.tint,
  } as CSSProperties;

  const atkSideStyle = {
    '--bt-unit-base': UNIT_BASE_HEX[data.attacker.unitClass],
  } as CSSProperties;

  const defSideStyle = {
    '--bt-unit-base': UNIT_BASE_HEX[data.defender.unitClass],
  } as CSSProperties;

  const atkHpScale = Math.max(0, Math.min(1, data.attacker.hpBefore / Math.max(1, data.attacker.maxHp)));
  const defGhostScale = Math.max(0, Math.min(1, barHp / Math.max(1, data.defender.maxHp)));
  const defFillScale = Math.max(0, Math.min(1, barHp / Math.max(1, data.defender.maxHp)));

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  return (
    <div
      className="bt-scope bt-clash-overlay"
      data-faction={factionKey}
      data-phase={phase}
      data-crit={data.isCrit && data.isHit ? 'true' : 'false'}
      data-hit={data.isHit ? 'true' : 'false'}
      data-lethal={data.isLethal && data.isHit ? 'true' : 'false'}
      data-weapon={weapon}
      data-reduced={isReduced ? 'true' : 'false'}
      role="dialog"
      aria-modal="true"
      aria-label={`Battle clash: ${data.attacker.name} attacks ${data.defender.name}`}
      onClick={() => handleUserSkip()}
    >
      <div className="bt-clash-frame" style={frameStyle}>
        {backdropUrl && (
          <div
            className="bt-clash-backdrop"
            style={{ backgroundImage: `url("${backdropUrl}")` }}
            aria-hidden="true"
          />
        )}
        <div className="bt-clash-terrain-wash" aria-hidden="true" />
        <div className="bt-clash-halftone" aria-hidden="true" />
        <div className="bt-clash-seam" aria-hidden="true" />

        {phase === 'loading' && showLoadingHint && (
          <div className="bt-loading-pill" role="status" aria-live="polite">
            <span className="bt-loading-dot" aria-hidden="true" />
            <span>LOADING COMBATANTS...</span>
          </div>
        )}

        {/* Terrain Accent Strip & Combat Modifier Chips */}
        <div className="bt-clash-topbar">
          <div className="bt-terrain-strip">
            <span>{data.terrainName ?? terrain.label}</span>
            {terrainDef !== 0 && (
              <span className="bt-terrain-def bt-tnum">
                {terrainDef > 0 ? `+${terrainDef} DEF` : `${terrainDef} DEF`}
              </span>
            )}
          </div>
          {chips.length > 0 && (
            <div className="bt-clash-modifiers">
              {chips.slice(0, 4).map((chip, idx) => (
                <span key={`${chip}-${idx}`} className="bt-mod-chip" data-tone={getModTone(chip)}>
                  {chip}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Combatant Stage */}
        <div className="bt-clash-arena">
          {/* Attacker (Left) */}
          <div className="bt-clash-side bt-clash-side--attacker" style={atkSideStyle}>
            <div className="bt-squad-hud">
              <div className="bt-squad-pips" aria-label={`${atkModels} of ${data.attacker.baseModels} models`}>
                {Array.from({ length: Math.max(1, data.attacker.baseModels) }).map((_, i) => (
                  <span
                    key={i}
                    className="bt-squad-pip"
                    data-state={i < atkModels ? 'alive' : 'dead'}
                  >
                    <svg className="bt-squad-pip-icon" viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="4.8" r="2.7" />
                      <path d="M4.2 12.2c0-2.1 1.7-3.6 3.8-3.6s3.8 1.5 3.8 3.6v.6H4.2z" />
                      <rect x="3" y="13.2" width="10" height="1.5" rx="0.75" />
                    </svg>
                  </span>
                ))}
                {data.attacker.baseModels > 1 && (
                  <span className="bt-squad-label bt-tnum">
                    {atkModels}/{data.attacker.baseModels}
                  </span>
                )}
              </div>
              {data.attacker.baseModels > 1 && (
                <div className="bt-atk-power-chip bt-tnum" data-tone={atkPowerTone}>
                  {atkDisplay !== null ? `ATK ${atkDisplay} · ${atkPct}%` : `ATK ${atkPct}%`}
                </div>
              )}
            </div>
            <div className="bt-clash-sprite-stage">
              <div className="bt-clash-floor-disc" aria-hidden="true" />
              {atkHasAny ? (
                <>
                  {atkHasIdle && atkIdleUrl && (
                    <img
                      className={`bt-clash-sprite-img ${!atkUseAction || !atkHasAction ? 'bt-sprite-active' : 'bt-sprite-standby'}`}
                      src={atkIdleUrl}
                      alt={data.attacker.name}
                      loading="eager"
                      decoding="sync"
                      draggable={false}
                      onError={() => markFailed(atkIdleUrl)}
                    />
                  )}
                  {atkHasAction && atkActionUrl && (
                    <img
                      className={`bt-clash-sprite-img ${atkUseAction || !atkHasIdle ? 'bt-sprite-active' : 'bt-sprite-standby'}`}
                      src={atkActionUrl}
                      alt={`${data.attacker.name} attack`}
                      loading="eager"
                      decoding="sync"
                      draggable={false}
                      onError={() => markFailed(atkActionUrl)}
                    />
                  )}
                </>
              ) : (
                <div className="bt-clash-sprite-fallback">{unitInitials(data.attacker.name)}</div>
              )}
            </div>
          </div>

          {/* Defender (Right) */}
          <div className="bt-clash-side bt-clash-side--defender" style={defSideStyle}>
            <div className="bt-squad-hud">
              <div className="bt-squad-pips" aria-label={`${defModelsNow} of ${data.defender.baseModels} models`}>
                {Array.from({ length: Math.max(1, data.defender.baseModels) }).map((_, i) => {
                  const state =
                    i < defModelsNow
                      ? 'alive'
                      : i < defModelsBefore && showDamagePopup
                        ? 'dropped'
                        : 'dead';
                  return (
                    <span key={i} className="bt-squad-pip" data-state={state}>
                      <svg className="bt-squad-pip-icon" viewBox="0 0 16 16" aria-hidden="true">
                        <circle cx="8" cy="4.8" r="2.7" />
                        <path d="M4.2 12.2c0-2.1 1.7-3.6 3.8-3.6s3.8 1.5 3.8 3.6v.6H4.2z" />
                        <rect x="3" y="13.2" width="10" height="1.5" rx="0.75" />
                      </svg>
                    </span>
                  );
                })}
                {data.defender.baseModels > 1 && (
                  <span className="bt-squad-label bt-tnum">
                    {defModelsNow}/{data.defender.baseModels}
                  </span>
                )}
              </div>
              {isPostDropPhase && (
                <div className="bt-model-drop-badge bt-tnum">
                  -{droppedModelCount} MODEL · {defAfterPct}% ATK
                </div>
              )}
            </div>
            <div className="bt-clash-sprite-stage">
              <div className="bt-clash-floor-disc" aria-hidden="true" />
              {data.isHit && phase === 'impact' && !isReduced && (
                <div className="bt-defender-hit-flash" aria-hidden="true" />
              )}
              {defHasAny ? (
                <>
                  {defUniqueSprites.map((sprite) => (
                    <img
                      key={sprite.url}
                      className={`bt-clash-sprite-img ${sprite.url === defActiveUrl ? 'bt-sprite-active' : 'bt-sprite-standby'}`}
                      src={sprite.url}
                      alt={sprite.alt}
                      loading="eager"
                      decoding="sync"
                      draggable={false}
                      onError={() => markFailed(sprite.url)}
                    />
                  ))}
                  {isPostDropPhase && !isReduced && defDropGhostUrl && defDropGhostUrl !== defActiveUrl && (
                    <img
                      className="bt-clash-sprite-img bt-clash-sprite-drop-ghost"
                      src={defDropGhostUrl}
                      alt=""
                      aria-hidden="true"
                      loading="eager"
                      decoding="sync"
                      draggable={false}
                    />
                  )}
                </>
              ) : (
                <div className="bt-clash-sprite-fallback">{unitInitials(data.defender.name)}</div>
              )}
            </div>
          </div>
        </div>

        {/* Dynamic Weapon & Defense FX */}
        {showImpactFx && (
          <div className="bt-fx-layer" aria-hidden="true">
            <svg className="bt-fx-svg" viewBox="0 0 860 390" preserveAspectRatio="none">
              {!data.isHit && (
                <g className="bt-fx-miss-streaks">
                  <path d="M470 140 L760 118" stroke="#cbd5e1" strokeWidth="5" strokeLinecap="round" opacity="0.7" />
                  <path d="M510 195 L790 182" stroke="#94a3b8" strokeWidth="3" strokeLinecap="round" opacity="0.6" />
                  <path d="M485 245 L730 232" stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" opacity="0.5" />
                </g>
              )}

              {data.isHit && weapon === 'melee' && (
                <g className="bt-fx-melee-arc">
                  <path
                    d="M520 75 Q680 180 545 315 Q625 188 498 88 Z"
                    fill={data.isCrit ? '#fef08a' : '#f8fafc'}
                    opacity="0.92"
                  />
                  <path
                    d="M460 110 Q660 200 570 325"
                    stroke={data.isCrit ? '#f59e0b' : '#38bdf8'}
                    strokeWidth="6"
                    fill="none"
                    strokeLinecap="round"
                  />
                </g>
              )}

              {data.isHit && weapon === 'ranged' && (
                <g className="bt-fx-ranged-beam">
                  <line x1="250" y1="196" x2="640" y2="188" stroke={data.isCrit ? '#fef08a' : '#38bdf8'} strokeWidth="14" opacity="0.45" strokeLinecap="round" />
                  <line x1="250" y1="196" x2="640" y2="188" stroke="#ffffff" strokeWidth="5" strokeLinecap="round" />
                  <circle cx="640" cy="188" r="24" fill={data.isCrit ? '#fef08a' : '#7dd3fc'} opacity="0.85" />
                </g>
              )}

              {data.isHit && weapon === 'siege' && (
                <>
                  <g className="bt-fx-siege-shell">
                    <circle cx="430" cy="160" r="11" fill="#f97316" stroke="#fef08a" strokeWidth="3" />
                  </g>
                  <g className="bt-fx-siege-blast">
                    <circle cx="615" cy="200" r="56" fill="none" stroke="#f97316" strokeWidth="10" opacity="0.9" />
                    <circle cx="615" cy="200" r="34" fill="#fef08a" opacity="0.72" />
                  </g>
                </>
              )}

              {data.isHit && weapon === 'armor_piercing' && (
                <g className="bt-fx-ap-lance">
                  <polygon points="270,192 675,180 620,204 270,206" fill="#fef08a" opacity="0.95" />
                  <line x1="560" y1="130" x2="670" y2="255" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
                  <line x1="660" y1="138" x2="555" y2="245" stroke="#38bdf8" strokeWidth="3" strokeLinecap="round" />
                </g>
              )}

              {data.isHit && data.shieldMitigated && (
                <g className="bt-fx-shield-barrier">
                  <path
                    d="M540 120 L588 156 L588 228 L540 264 L524 228 L524 156 Z"
                    fill="rgba(56, 189, 248, 0.25)"
                    stroke="#7dd3fc"
                    strokeWidth="5"
                  />
                  <line x1="538" y1="114" x2="594" y2="270" stroke="#e2e8f0" strokeWidth="2.5" opacity="0.8" />
                </g>
              )}
            </svg>
          </div>
        )}

        {/* Crit 2-frame flash, diagonal shatter & iconic banner */}
        {data.isCrit && data.isHit && phase === 'impact' && !isReduced && (
          <>
            <div className="bt-crit-flash" aria-hidden="true" />
            <svg className="bt-crit-shatter" viewBox="0 0 860 390" preserveAspectRatio="none" aria-hidden="true">
              <polygon points="0,120 460,185 120,0" fill="rgba(254, 240, 138, 0.28)" />
              <line x1="620" y1="185" x2="110" y2="28" stroke="#fef08a" strokeWidth="4" opacity="0.9" />
              <line x1="620" y1="185" x2="860" y2="48" stroke="#ffffff" strokeWidth="3.5" opacity="0.85" />
              <line x1="620" y1="185" x2="840" y2="338" stroke="#f59e0b" strokeWidth="3" opacity="0.8" />
              <line x1="620" y1="185" x2="220" y2="368" stroke="#fef08a" strokeWidth="3.5" opacity="0.85" />
            </svg>
          </>
        )}
        {data.isCrit && data.isHit && (phase === 'impact' || phase === 'drain' || phase === 'hold') && (
          <div className="bt-crit-callout">
            {data.flavorLine ?? "THE STOCK MARKET ISN'T FAIR!"}
          </div>
        )}

        {/* Floating Damage / Miss Stamp */}
        {showDamagePopup && (
          <div
            className="bt-damage-popup"
            data-crit={data.isCrit && data.isHit ? 'true' : 'false'}
            data-miss={!data.isHit ? 'true' : 'false'}
          >
            <span className="bt-damage-number bt-tnum">
              {data.isHit ? `-${data.damage}` : 'MISS'}
            </span>
            {data.isHit && data.isCrit && <span className="bt-damage-tag">CRIT 1.5×</span>}
            {data.isHit && data.isTrueDamage && (
              <span className="bt-damage-tag" data-tone="true">TRUE DMG</span>
            )}
            {data.isHit && data.shieldMitigated && !data.isCrit && (
              <span className="bt-damage-tag" data-tone="shield">SHIELDED</span>
            )}
          </div>
        )}

        {showLethalStamp && !isReduced && <div className="bt-lethal-flash" aria-hidden="true" />}
        {showLethalStamp && <div className="bt-lethal-stamp">LETHAL · KO</div>}
        {saviorTriggeredUi && data.postHitHeal && (
          <div className="bt-savior-badge bt-tnum" data-testid="bt-savior-badge">
            {data.postHitHeal.label} +{data.postHitHeal.amount} HP
          </div>
        )}

        {/* Bottom HP Drain Bars */}
        <div className="bt-clash-footer">
          <div className="bt-unit-bar" style={atkSideStyle}>
            <div className="bt-unit-bar-head">
              <span className="bt-team-badge" data-owner={data.attacker.owner}>
                {data.attacker.owner === 'p1' ? '▲ P1' : '▼ P2'}
              </span>
              <span className="bt-unit-class-dot" aria-hidden="true" />
              <span className="bt-unit-name">{data.attacker.name}</span>
            </div>
            <div className="bt-hp-row">
              <div className="bt-hp-track">
                <div
                  className="bt-hp-fill"
                  data-owner={data.attacker.owner}
                  style={{ transform: `scaleX(${atkHpScale})` }}
                />
              </div>
              <span className="bt-hp-readout bt-tnum">
                {data.attacker.hpBefore}/{data.attacker.maxHp}
              </span>
            </div>
          </div>

          <div className="bt-clash-odds bt-tnum">
            {data.attackLabel ? <span>{data.attackLabel}</span> : <span>VS</span>}
            {(data.hitPct !== undefined || data.critPct !== undefined) && (
              <span>
                {data.hitPct !== undefined ? `${Math.round(data.hitPct)}%` : '--'}
                {data.critPct !== undefined ? ` · ${Math.round(data.critPct)}%C` : ''}
              </span>
            )}
          </div>

          <div className="bt-unit-bar bt-unit-bar--right" style={defSideStyle}>
            <div className="bt-unit-bar-head">
              <span className="bt-unit-name">{data.defender.name}</span>
              <span className="bt-unit-class-dot" aria-hidden="true" />
              <span className="bt-team-badge" data-owner={data.defender.owner}>
                {data.defender.owner === 'p1' ? '▲ P1' : '▼ P2'}
              </span>
            </div>
            <div className="bt-hp-row">
              <div className="bt-hp-track">
                <div
                  className="bt-hp-ghost"
                  style={{ transform: `scaleX(${defGhostScale})` }}
                />
                <div
                  className="bt-hp-fill"
                  data-owner={data.defender.owner}
                  style={{ transform: `scaleX(${defFillScale})` }}
                />
              </div>
              <span className="bt-hp-readout bt-tnum">
                {Math.max(0, displayedHp)}/{data.defender.maxHp}
              </span>
            </div>
          </div>
        </div>

        <div className="bt-skip-hint">Tap or press Space / Esc to skip</div>
      </div>
    </div>
  );
}

export default BattleClashModal;
