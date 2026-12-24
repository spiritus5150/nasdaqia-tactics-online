/**
 * Nasdaqia Tactics Online v1 — Battle Theater Type Contracts
 *
 * Public props & data models for:
 *  - `<BattleClashModal />` — Skippable anime Battle Clash vignette
 *  - `<HyperscaleCutIn />` — Hyperscale Transform, Ultimate & Exec/Sig Cut-Ins
 *  - `<EventBanner />` — Match milestone toasts & Victory/Defeat overlays
 */

import type {
  Faction,
  PlayerId,
  TickerSymbol,
  TileType,
  UnitClass,
  WinReason,
} from '../../core/types';

export type VignetteSpeed = 'normal' | 'fast' | 'skip';

export type BattleWeaponClass = 'melee' | 'ranged' | 'siege' | 'armor_piercing';

// ---------------------------------------------------------------------------
// Battle Clash Vignette
// ---------------------------------------------------------------------------

export interface BattleClashUnitData {
  id: string;
  defId: string;
  name: string;
  owner: PlayerId;
  faction: Faction;
  unitClass: UnitClass;
  /** Asset path relative to `public/` (e.g. `assets/sprites/APP-SOL-1.webp`). Resolved via `assetUrl()`. */
  idleSprite: string;
  attackSprite?: string | null;
  reactionSprite?: string | null;
  afterIdleSprite?: string | null;
  afterReactionSprite?: string | null;
  isHyperscale?: boolean;
  hpBefore: number;
  hpAfter: number;
  maxHp: number;
  baseModels: number;
  atk?: number;
  baseAtk?: number;
  effectiveAtk?: number;
  atkMultiplier?: number;
  def?: number;
  isLarge?: boolean;
  isElite?: boolean;
  traits?: string[];
}

export interface BattleClashData {
  /** Optional unique id so consecutive identical clashes reliably restart choreography. */
  id?: string;
  attacker: BattleClashUnitData;
  defender: BattleClashUnitData;
  damage: number;
  hitPct?: number;
  critPct?: number;
  isHit: boolean;
  isCrit: boolean;
  isTrueDamage?: boolean;
  isLethal: boolean;
  /** Inferred from attacker class / distance / traits when omitted. */
  weaponClass?: BattleWeaponClass;
  distance?: number;
  terrainType: TileType;
  terrainName?: string;
  terrainDefBonus?: number;
  mapId?: string;
  /** Optional `assets/maps/<id>_{day,night}.webp` path; auto-resolved via `assetUrl()`. */
  mapBackdrop?: string | null;
  isNight?: boolean;
  shieldMitigated?: boolean;
  armorPiercing?: boolean;
  closingBellActive?: boolean;
  modifiers?: string[];
  attackLabel?: string;
  /** Optional crit callout override (defaults to `"THE STOCK MARKET ISN'T FAIR!"`). */
  flavorLine?: string;
  /** Optional post-hit reactive heal (e.g. Asha Savior) animated cleanly after the damage drop. */
  postHitHeal?: {
    amount: number;
    hpPostDamage: number;
    label: string;
  };
}

export interface BattleClashModalProps {
  data: BattleClashData | null;
  speed?: VignetteSpeed;
  reducedMotion?: boolean;
  onComplete: () => void;
  onSkip?: () => void;
}

// ---------------------------------------------------------------------------
// Hyperscale Transform & Ultimate / Exec / Signature Cut-In
// ---------------------------------------------------------------------------

export type HyperscaleCutInMode =
  | 'hyperscale'
  | 'ultimate'
  | 'executive'
  | 'signature'
  | 'revert';

export interface HyperscaleCutInData {
  id?: string;
  mode: HyperscaleCutInMode;
  faction: Faction;
  ticker?: TickerSymbol;
  owner?: PlayerId;
  actorName: string;
  actorDefId?: string;
  /** Banner title — e.g. `"WHITE CORE"`, `"HOSTILE TAKEOVER"`, `"PROPILOT 365"`. */
  title: string;
  subtitle?: string;
  /** Hyperscale form title override (auto-mapped from `faction` when omitted). */
  formName?: string;
  skillId?: string;
  hypeCost?: number;
  /** Stat/effect chip tags displayed on transform or cut-in banners. */
  statBadges?: string[];
  /** Concise impact summary badge (e.g. `"20 TRUE DMG · 3 ENEMIES"`). */
  effectBadge?: string;
  /** Optional relative asset paths; auto-resolved for all 5 Goddesses if omitted. */
  humanSprite?: string | null;
  hyperSprite?: string | null;
  cutinSprite?: string | null;
  attackSprite?: string | null;
}

export interface HyperscaleCutInProps {
  data: HyperscaleCutInData | null;
  speed?: VignetteSpeed;
  reducedMotion?: boolean;
  onComplete: () => void;
  onSkip?: () => void;
}

// ---------------------------------------------------------------------------
// Systemic Match Event Banners & Victory/Defeat Overlay
// ---------------------------------------------------------------------------

export type EventBannerKind =
  | 'OPENING_BELL'
  | 'CLOSING_BELL'
  | 'MONOPOLY_COUNTDOWN'
  | 'MONOPOLY_BROKEN'
  | 'EARNINGS_CALL_PING'
  | 'GUIDANCE_BEAT'
  | 'GUIDANCE_MISS'
  | 'AI_BOOM'
  | 'AI_BUST'
  | 'MARKET_SHIFT'
  | 'TURN_START'
  | 'MONETIZED_FLANK'
  | 'PROPILOT_ALERT'
  | 'PASSIVE_TRIGGER'
  | 'VICTORY'
  | 'DEFEAT';

export interface EventBannerAction {
  label: string;
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
}

export interface EventBannerRankSummary {
  trackId: 'paper' | 'trading';
  trackLabel: string;
  tag: string;
  counted: boolean;
  reason: string | null;
  tierName: string;
  tierColor: string;
  inPlacement: boolean;
  placementsCompleted: number;
  placementsRequired: number;
  newShares: number;
  sharesFormatted: string;
  sharesDelta: number;
  sharesDeltaFormatted: string;
  eventBonusApplied?: boolean;
  eventMultiplier?: number;
  appliedEventName?: string | null;
  promoted: boolean;
  demoted: boolean;
  dampened?: boolean;
  progressPct: number;
  nextTierName: string | null;
  sharesToNext: number;
}

export interface EventBannerData {
  id?: string;
  kind: EventBannerKind;
  title?: string;
  subtitle?: string;
  detail?: string;
  owner?: PlayerId;
  faction?: Faction;
  ticker?: TickerSymbol;
  round?: number;
  roundsLeft?: number;
  turnNumber?: number;
  hypeDelta?: number;
  monopolyStep?: 1 | 2 | 3;
  exchangeCount?: number;
  winReason?: WinReason;
  isAfterHours?: boolean;
  mapName?: string;
  flankLabel?: string;
  chips?: string[];
  /** Defaults to `true` for `VICTORY` / `DEFEAT` and `false` for mid-match banners. */
  blocking?: boolean;
  /** Override auto-dismiss timeout (ms). Ignored for sticky `VICTORY` / `DEFEAT`. */
  durationMs?: number;
  stats?: Array<{ label: string; value: string }>;
  rankSummary?: EventBannerRankSummary;
}

export interface EventBannerProps {
  data: EventBannerData | null;
  speed?: VignetteSpeed;
  reducedMotion?: boolean;
  onDismiss?: () => void;
  onRematch?: () => void;
  onViewReplay?: () => void;
  onReturnToLobby?: () => void;
  actions?: EventBannerAction[];
}
