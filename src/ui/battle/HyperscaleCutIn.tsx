import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FACTION_TO_KEY, FACTION_TO_TICKER, type FactionKey } from '../../core/types';
import { audioEngine } from '../../audio/AudioEngine';
import {
  isBattleImageDecoded,
  preloadAndDecodeImages,
  resolveBattleAsset,
} from './spritePreload';
import type { HyperscaleCutInData, HyperscaleCutInProps } from './types';
import './battle.css';

type CutInPhase = 'loading' | 'enter' | 'compile' | 'flash' | 'reveal' | 'chips' | 'hold' | 'exit';

const HYPERSCALE_FORM_NAMES: Readonly<Record<FactionKey, string>> = {
  appla: 'WHITE CORE',
  micro: 'AZURE WINDOW',
  alpha: 'CHROME IRIS',
  metty: 'HORIZON HEART',
  nivi: 'EMERALD BLACKWELL',
};

const DEFAULT_HYPERSCALE_CHIPS = ['+2 ATK', '+2 DEF', '+1 MOV', '-1H SKILLS'] as const;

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
    // Headless / test environment without Web Audio.
  }
}

function resolveMiniSkillSfx(data: HyperscaleCutInData): { cue: string; volume?: number } {
  const hay = `${data.title} ${data.subtitle ?? ''} ${data.effectBadge ?? ''}`;
  if (/heal|buyback|grace|applacare|margins|boost/i.test(hay)) {
    return { cue: 'sfx_skill_buff_heal' };
  }
  if (/propilot|freeze|lock|shadowban|doomscroll|lawsuit/i.test(hay)) {
    return { cue: 'sfx_skill_debuff_freeze' };
  }
  if (/takeover|steal|hijack|handoff|acquisition/i.test(hay)) {
    return { cue: 'sfx_skill_steal_hijack' };
  }
  return { cue: 'sfx_cutin_ultimate', volume: 0.72 };
}

function getCutInPreloadList(current: HyperscaleCutInData): Array<string | null | undefined> {
  const fk = FACTION_TO_KEY[current.faction];
  const preloadList: Array<string | null | undefined> = [];
  if (current.mode === 'hyperscale' || current.mode === 'revert') {
    preloadList.push(
      current.humanSprite ?? `assets/sprites/goddess_${fk}_human.webp`,
      current.hyperSprite ?? `assets/sprites/goddess_${fk}_hyper.webp`
    );
  } else if (current.mode === 'ultimate') {
    preloadList.push(current.cutinSprite ?? `assets/sprites/cutin_${fk}.webp`);
  } else {
    const miniRel =
      current.attackSprite ??
      (current.actorDefId
        ? `assets/sprites/atk_${current.actorDefId}.webp`
        : (current.hyperSprite ?? `assets/sprites/goddess_${fk}_hyper.webp`));
    preloadList.push(miniRel);
    if (current.actorDefId) {
      preloadList.push(`assets/sprites/${current.actorDefId}.webp`);
    }
  }
  return preloadList;
}

export function HyperscaleCutIn(props: HyperscaleCutInProps) {
  const { data } = props;
  if (!data) return null;
  const cutInKey = data.id ?? `${data.mode}:${data.faction}:${data.skillId ?? data.title}:${data.actorName}`;
  return <HyperscaleCutInInner key={cutInKey} {...props} data={data} cutInKey={cutInKey} />;
}

function HyperscaleCutInInner({
  data,
  cutInKey,
  speed = 'normal',
  reducedMotion,
  onComplete,
  onSkip,
}: HyperscaleCutInProps & { data: HyperscaleCutInData; cutInKey: string }) {
  const initialWarm = useMemo(
    () => getCutInPreloadList(data).every((rel) => isBattleImageDecoded(rel)),
    [data]
  );

  const [phase, setPhase] = useState<CutInPhase>(() => (initialWarm ? 'enter' : 'loading'));
  const [showLoadingHint, setShowLoadingHint] = useState(false);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const doneRef = useRef(false);
  const mountedAtRef = useRef<number>(0);
  const startMsRef = useRef<number>(0);
  const timersRef = useRef<number[]>([]);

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
    const current = dataRef.current;
    if (!current) return;
    // 300ms safety floor from mount + 250ms after hyperscale choreography starts prevents accidental tap-skip
    if (!isReduced) {
      const now = performance.now();
      if (
        (mountedAtRef.current > 0 && now - mountedAtRef.current < 300) ||
        (current.mode === 'hyperscale' && startMsRef.current > 0 && now - startMsRef.current < 250)
      ) {
        return;
      }
    }
    finish(true);
  }, [isReduced, finish]);

  useEffect(() => {
    const current = dataRef.current;
    if (!current || !cutInKey) return;
    let cancelled = false;
    doneRef.current = false;
    mountedAtRef.current = performance.now();
    startMsRef.current = 0;
    setFailedUrls(new Set());
    setShowLoadingHint(false);

    if (speed === 'skip') {
      finish(false);
      return;
    }

    const preloadList = getCutInPreloadList(current);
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

      const scale = isReduced ? 0.25 : speed === 'fast' ? 0.55 : 1;
      const t = (ms: number) => Math.max(20, Math.round(ms * scale));

      const schedule = (delay: number, fn: () => void) => {
        timersRef.current.push(window.setTimeout(fn, delay));
      };

      if (current.mode === 'hyperscale') {
        setPhase('enter');
        safePlaySfx('sfx_hyperscale_transform');
        const exitAt = t(2150);
        const endAt = Math.max(exitAt + 60, isReduced ? 500 : t(2350));
        schedule(t(280), () => setPhase('compile'));
        schedule(t(700), () => setPhase('flash'));
        schedule(t(860), () => setPhase('reveal'));
        schedule(t(1450), () => {
          setPhase('chips');
          safePlaySfx('sfx_fow_reveal', 0.45);
        });
        schedule(exitAt, () => setPhase('exit'));
        schedule(endAt, () => finish(false));
      } else if (current.mode === 'revert') {
        setPhase('enter');
        safePlaySfx('sfx_hyperscale_revert');
        const exitAt = t(820);
        const endAt = Math.max(exitAt + 60, isReduced ? 320 : t(980));
        schedule(t(220), () => setPhase('compile'));
        schedule(t(520), () => setPhase('reveal'));
        schedule(exitAt, () => setPhase('exit'));
        schedule(endAt, () => finish(false));
      } else if (current.mode === 'ultimate') {
        setPhase('enter');
        safePlaySfx('sfx_cutin_ultimate');
        const exitAt = t(960);
        const endAt = Math.max(exitAt + 60, isReduced ? 340 : t(1150));
        schedule(t(140), () => setPhase('hold'));
        schedule(exitAt, () => setPhase('exit'));
        schedule(endAt, () => finish(false));
      } else {
        // executive / signature mini cut-in
        setPhase('enter');
        const sfx = resolveMiniSkillSfx(current);
        safePlaySfx(sfx.cue, sfx.volume);
        const exitAt = t(760);
        const endAt = Math.max(exitAt + 60, isReduced ? 320 : t(940));
        schedule(t(130), () => setPhase('hold'));
        schedule(exitAt, () => setPhase('exit'));
        schedule(endAt, () => finish(false));
      }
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
  }, [cutInKey, speed, isReduced, finish, clearTimers]);

  useEffect(() => {
    if (!cutInKey || speed === 'skip') return;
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
  }, [cutInKey, speed, handleUserSkip]);

  if (!data || speed === 'skip') return null;

  const factionKey = FACTION_TO_KEY[data.faction];
  const ticker = data.ticker ?? FACTION_TO_TICKER[data.faction];
  const formName = data.formName ?? HYPERSCALE_FORM_NAMES[factionKey];

  const humanPath = resolveBattleAsset(data.humanSprite ?? `assets/sprites/goddess_${factionKey}_human.webp`);
  const hyperPath = resolveBattleAsset(data.hyperSprite ?? `assets/sprites/goddess_${factionKey}_hyper.webp`);
  const cutinPath = resolveBattleAsset(data.cutinSprite ?? `assets/sprites/cutin_${factionKey}.webp`);
  const miniPortraitPath = data.attackSprite
    ? resolveBattleAsset(data.attackSprite)
    : data.mode === 'executive' || data.mode === 'signature'
      ? data.actorDefId
        ? resolveBattleAsset(`assets/sprites/atk_${data.actorDefId}.webp`)
        : hyperPath
      : null;

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  // Mode A: Hyperscale Transformation or Revert
  if (data.mode === 'hyperscale' || data.mode === 'revert') {
    const isRevert = data.mode === 'revert';
    const showingHyper = isRevert
      ? phase === 'loading' || phase === 'enter' || phase === 'compile'
      : phase === 'flash' || phase === 'reveal' || phase === 'chips' || phase === 'exit';
    const chips = data.statBadges ?? (isRevert ? [] : [...DEFAULT_HYPERSCALE_CHIPS]);

    return (
      <div
        className="bt-scope bt-cutin-overlay"
        data-faction={factionKey}
        data-mode={data.mode}
        data-phase={phase}
        data-reduced={isReduced ? 'true' : 'false'}
        role="dialog"
        aria-modal="true"
        aria-label={`${data.actorName} ${isRevert ? 'reverted from Hyperscale' : `Hyperscale Form ${formName}`}`}
        onClick={handleUserSkip}
      >
        <div className="bt-hyper-iris" aria-hidden="true" />
        <div className="bt-hyper-slash-bg" aria-hidden="true" />
        {!isRevert && <div className="bt-hyper-pillar" aria-hidden="true" />}
        {!isRevert && <div className="bt-hyper-wings" aria-hidden="true" />}
        {!isRevert && phase === 'flash' && !isReduced && (
          <div className="bt-hyper-flash" aria-hidden="true" />
        )}

        {phase === 'loading' && showLoadingHint && (
          <div className="bt-loading-pill" role="status" aria-live="polite">
            <span className="bt-loading-dot" aria-hidden="true" />
            <span>CHARGING HYPERSCALE...</span>
          </div>
        )}

        <div className="bt-hyper-stage">
          <div className="bt-hyper-sprite-wrap">
            {!failedUrls.has(humanPath) && (
              <img
                className={`bt-hyper-sprite bt-hyper-sprite--human ${!showingHyper ? 'bt-hyper-layer-active' : 'bt-hyper-layer-hidden'}`}
                src={humanPath}
                alt={`${data.actorName} Human`}
                loading="eager"
                decoding="sync"
                draggable={false}
                onError={() => markFailed(humanPath)}
              />
            )}
            {!failedUrls.has(hyperPath) && (
              <img
                className={`bt-hyper-sprite bt-hyper-sprite--hyper ${showingHyper ? 'bt-hyper-layer-active' : 'bt-hyper-layer-hidden'}`}
                src={hyperPath}
                alt={`${data.actorName} Hyperscale`}
                loading="eager"
                decoding="sync"
                draggable={false}
                onError={() => markFailed(hyperPath)}
              />
            )}
            <div className="bt-hyper-scanline" aria-hidden="true" />
          </div>

          <div className="bt-hyper-banner">
            {factionKey === 'alpha' && <div className="bt-alpha-bar" aria-hidden="true" />}
            <span className="bt-hyper-kicker">
              {isRevert ? 'HYPERSCALE DEPLETED' : `${data.actorName} · ${ticker}`}
            </span>
            <h2 className="bt-hyper-title">
              {isRevert
                ? data.title || 'REVERTED TO HUMAN FORM'
                : `HYPERSCALE FORM — ${formName}`}
            </h2>
          </div>

          {chips.length > 0 && (phase === 'chips' || phase === 'exit' || (isReduced && phase === 'reveal')) && (
            <div className="bt-hyper-chips">
              {chips.map((chip, idx) => (
                <span
                  key={`${chip}-${idx}`}
                  className="bt-hyper-chip"
                  style={{ animationDelay: `${idx * 65}ms` }}
                >
                  {chip}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="bt-skip-hint">Tap or press Space / Esc to skip</div>
      </div>
    );
  }

  // Mode B: Ultimate Full-Bleed Cut-In & Executive/Signature Mini Cut-In
  const isUltimate = data.mode === 'ultimate';
  const fallbackPortrait =
    data.actorDefId && miniPortraitPath && failedUrls.has(miniPortraitPath)
      ? resolveBattleAsset(`assets/sprites/${data.actorDefId}.webp`)
      : miniPortraitPath;

  return (
    <div
      className="bt-scope bt-cutin-overlay"
      data-faction={factionKey}
      data-mode={data.mode}
      data-phase={phase}
      data-reduced={isReduced ? 'true' : 'false'}
      role="dialog"
      aria-modal="true"
      aria-label={`${data.actorName} activates ${data.title}`}
      onClick={handleUserSkip}
    >
      {phase === 'loading' && showLoadingHint && (
        <div className="bt-loading-pill" role="status" aria-live="polite">
          <span className="bt-loading-dot" aria-hidden="true" />
          <span>LOADING CUT-IN...</span>
        </div>
      )}
      <div className="bt-slash-ribbon">
        {isUltimate && !failedUrls.has(cutinPath) && (
          <img
            className="bt-slash-art"
            src={cutinPath}
            alt={`${data.actorName} Ultimate Cut-In`}
            loading="eager"
            decoding="sync"
            draggable={false}
            onError={() => markFailed(cutinPath)}
          />
        )}
        <div className="bt-slash-art-scrim" aria-hidden="true" />
        <div className="bt-cutin-speedlines" aria-hidden="true" />
        {factionKey === 'alpha' && (
          <div
            className="bt-alpha-bar"
            style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 8 }}
            aria-hidden="true"
          />
        )}

        <div className="bt-slash-inner">
          {!isUltimate && fallbackPortrait && !failedUrls.has(fallbackPortrait) && (
            <div className="bt-slash-mini-portrait">
              <img
                src={fallbackPortrait}
                alt={data.actorName}
                loading="eager"
                decoding="sync"
                draggable={false}
                onError={() => markFailed(fallbackPortrait)}
              />
            </div>
          )}

          <div className="bt-slash-copy">
            <div className="bt-slash-meta">
              <span className="bt-slash-pill" data-tone="dark">
                {data.owner ? (data.owner === 'p1' ? '▲ ' : '▼ ') : ''}
                {data.actorName}
              </span>
              <span className="bt-slash-pill bt-tnum">
                {ticker}
                {data.hypeCost !== undefined ? ` · ${data.hypeCost}H` : ''}
              </span>
              {!isUltimate && (
                <span className="bt-slash-pill" data-tone="dark">
                  {data.mode === 'signature' ? 'SIGNATURE' : 'EXECUTIVE'}
                </span>
              )}
            </div>
            <h2 className="bt-slash-title">{data.title}</h2>
            {(data.effectBadge || data.subtitle) && (
              <div className="bt-slash-subtitle">{data.effectBadge ?? data.subtitle}</div>
            )}
          </div>
        </div>
      </div>

      <div className="bt-skip-hint">Tap or press Space / Esc to skip</div>
    </div>
  );
}

export default HyperscaleCutIn;
