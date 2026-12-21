/**
 * Nasdaqia Tactics Online v1 — Smart Goddess Pick, Army Draft & Formation Deploy AI
 *
 * Implements:
 * - Market-aware Goddess selection (`bull_surge` favors high-beta aggro Nivi/Metty,
 *   `bear_crash` / defensive meta favors Appla/Micro, `quant_pro` counter-picks).
 * - Legally validated army drafting across Small ($24), Medium Ranked ($48), and
 *   Large ($72) tiers respecting copy caps (<=3), Death Fodder caps (<=4),
 *   Executive/Signature caps, and faction purity.
 * - Synergy-aware 3-row formation deployment with topological/temp-slot sequencing
 *   so sequential `PLACE_UNIT` calls produce ZERO `OCCUPIED` errors across all 9 maps.
 */

import {
  FACTION_LIST,
  getEffectiveTileType,
  getFlankForX,
  getFootprintTiles,
  getGoddessMarketModifier,
  getOpponent,
  hasTrait,
  validateDraft,
} from '../core';
import type {
  CanonicalGameData,
  Faction,
  FlankIndex,
  GameState,
  GridPos,
  MatchTierId,
  PlayerId,
  UnitInstance,
} from '../core';
import type { AIDifficulty } from '../state/aiBridge';

function isEliteDifficulty(d: AIDifficulty): boolean {
  return d === 'quant_pro' || d === 'grandmaster';
}
import { getPresetFor } from '../state/presets';

interface DraftArchetype {
  id: string;
  faction: Faction;
  tier: MatchTierId;
  tags: Array<'tall_elite' | 'anti_large' | 'swarm' | 'ranged' | 'aggro' | 'control' | 'ap'>;
  unitIds: string[];
}

/**
 * Additional competitive archetypes augmenting `src/state/presets.ts`.
 * Every list is validated via `validateDraft` before use.
 */
const EXTRA_ARCHETYPES: readonly DraftArchetype[] = [
  // --- SMALL ($24 · 0 Exec · 0 Sig) ---
  {
    id: 'ai_app_small_tall',
    faction: 'Appla',
    tier: 'small',
    tags: ['tall_elite', 'control', 'ap'],
    unitIds: ['APP-SPC-3', 'APP-TNK-3', 'APP-SOL-3', 'APP-FOD-3'],
  },
  {
    id: 'ai_app_small_wall',
    faction: 'Appla',
    tier: 'small',
    tags: ['anti_large', 'control'],
    unitIds: ['APP-TNK-3', 'APP-SOL-3', 'APP-CAV-2', 'APP-RNG-2', 'APP-SOL-1'],
  },
  {
    id: 'ai_mic_small_antilarge',
    faction: 'Micro',
    tier: 'small',
    tags: ['anti_large', 'ranged', 'control'],
    unitIds: ['MIC-TNK-3', 'MIC-TNK-2', 'MIC-TNK-2', 'MIC-RNG-3', 'MIC-DMG-1'],
  },
  {
    id: 'ai_mic_small_siege',
    faction: 'Micro',
    tier: 'small',
    tags: ['ranged', 'control'],
    unitIds: ['MIC-TNK-3', 'MIC-SGE-2', 'MIC-RNG-2', 'MIC-CAV-2', 'MIC-SOL-1'],
  },
  {
    id: 'ai_alp_small_marksmen',
    faction: 'Alpha',
    tier: 'small',
    tags: ['ranged', 'tall_elite'],
    unitIds: ['ALP-RNG-3', 'ALP-RNG-3', 'ALP-SGE-2', 'ALP-TNK-2', 'ALP-SOL-1'],
  },
  {
    id: 'ai_alp_small_blitz',
    faction: 'Alpha',
    tier: 'small',
    tags: ['aggro', 'anti_large'],
    unitIds: ['ALP-CAV-3', 'ALP-RNG-3', 'ALP-TNK-2', 'ALP-RNG-2', 'ALP-SOL-1'],
  },
  {
    id: 'ai_met_small_elite_aggro',
    faction: 'Metty',
    tier: 'small',
    tags: ['aggro', 'ap', 'tall_elite'],
    unitIds: ['MET-DMG-3', 'MET-CAV-3', 'MET-SOL-2', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'ai_met_small_wide',
    faction: 'Metty',
    tier: 'small',
    tags: ['swarm', 'aggro'],
    unitIds: ['MET-CAV-2', 'MET-CAV-2', 'MET-DMG-2', 'MET-RNG-2', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'ai_niv_small_artillery',
    faction: 'Nivi',
    tier: 'small',
    tags: ['ranged', 'tall_elite', 'anti_large'],
    unitIds: ['NIV-SGE-3', 'NIV-TNK-3', 'NIV-RNG-3', 'NIV-SOL-1'],
  },
  {
    id: 'ai_niv_small_ap',
    faction: 'Nivi',
    tier: 'small',
    tags: ['ap', 'aggro', 'tall_elite'],
    unitIds: ['NIV-SPC-3', 'NIV-RNG-3', 'NIV-TNK-2', 'NIV-DMG-1', 'NIV-FOD-3'],
  },

  // --- MEDIUM RANKED ($48 · 1 Exec · 1 Sig) ---
  {
    id: 'ai_app_med_tall',
    faction: 'Appla',
    tier: 'medium_ranked',
    tags: ['tall_elite', 'control', 'ap'],
    unitIds: ['APP-SIG-1', 'APP-EXC-2', 'APP-SPC-3', 'APP-TNK-3', 'APP-SOL-3', 'APP-RNG-2'],
  },
  {
    id: 'ai_app_med_antilarge',
    faction: 'Appla',
    tier: 'medium_ranked',
    tags: ['anti_large', 'control'],
    unitIds: ['APP-SIG-1', 'APP-EXC-1', 'APP-TNK-3', 'APP-TNK-3', 'APP-RNG-3', 'APP-CAV-2', 'APP-SOL-1'],
  },
  {
    id: 'ai_mic_med_savior',
    faction: 'Micro',
    tier: 'medium_ranked',
    tags: ['tall_elite', 'control', 'anti_large'],
    unitIds: ['MIC-SIG-1', 'MIC-EXC-2', 'MIC-TNK-3', 'MIC-SPC-3', 'MIC-RNG-3', 'MIC-CAV-2'],
  },
  {
    id: 'ai_mic_med_cloud',
    faction: 'Micro',
    tier: 'medium_ranked',
    tags: ['ranged', 'control', 'anti_large'],
    unitIds: ['MIC-SIG-1', 'MIC-EXC-1', 'MIC-SGE-3', 'MIC-RNG-3', 'MIC-TNK-3', 'MIC-TNK-2', 'MIC-DMG-1', 'MIC-SOL-1'],
  },
  {
    id: 'ai_alp_med_monopoly',
    faction: 'Alpha',
    tier: 'medium_ranked',
    tags: ['ranged', 'control', 'aggro'],
    unitIds: ['ALP-SIG-1', 'ALP-EXC-1', 'ALP-RNG-3', 'ALP-RNG-3', 'ALP-CAV-3', 'ALP-TNK-3', 'ALP-SOL-2', 'ALP-SOL-1'],
  },
  {
    id: 'ai_alp_med_ap',
    faction: 'Alpha',
    tier: 'medium_ranked',
    tags: ['ap', 'tall_elite', 'ranged'],
    unitIds: ['ALP-SIG-1', 'ALP-EXC-2', 'ALP-SPC-3', 'ALP-RNG-3', 'ALP-TNK-3', 'ALP-CAV-2', 'ALP-SOL-1'],
  },
  {
    id: 'ai_met_med_mossi',
    faction: 'Metty',
    tier: 'medium_ranked',
    tags: ['aggro', 'ap', 'control'],
    unitIds: ['MET-SIG-1', 'MET-EXC-2', 'MET-DMG-3', 'MET-CAV-3', 'MET-SOL-3', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'ai_met_med_swarm',
    faction: 'Metty',
    tier: 'medium_ranked',
    tags: ['swarm', 'aggro'],
    unitIds: ['MET-EXC-2', 'MET-CAV-3', 'MET-CAV-2', 'MET-DMG-2', 'MET-DMG-2', 'MET-RNG-2', 'MET-TNK-2', 'MET-SOL-2', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'ai_niv_med_guidance',
    faction: 'Nivi',
    tier: 'medium_ranked',
    tags: ['ranged', 'ap', 'tall_elite'],
    unitIds: ['NIV-SIG-1', 'NIV-EXC-1', 'NIV-RNG-3', 'NIV-SGE-3', 'NIV-TNK-3', 'NIV-DMG-1'],
  },
  {
    id: 'ai_niv_med_lock',
    faction: 'Nivi',
    tier: 'medium_ranked',
    tags: ['control', 'tall_elite', 'anti_large'],
    unitIds: ['NIV-SIG-1', 'NIV-EXC-2', 'NIV-TNK-3', 'NIV-SPC-3', 'NIV-RNG-3', 'NIV-FOD-3'],
  },

  // --- LARGE ($72 · 2 Exec · 1 Sig) ---
  {
    id: 'ai_app_large_tall',
    faction: 'Appla',
    tier: 'large',
    tags: ['tall_elite', 'ap', 'control'],
    unitIds: ['APP-SIG-1', 'APP-EXC-1', 'APP-EXC-2', 'APP-SPC-3', 'APP-TNK-3', 'APP-TNK-3', 'APP-RNG-3', 'APP-SOL-3', 'APP-CAV-2', 'APP-SOL-1'],
  },
  {
    id: 'ai_mic_large_fortress',
    faction: 'Micro',
    tier: 'large',
    tags: ['anti_large', 'control', 'ranged'],
    unitIds: ['MIC-SIG-1', 'MIC-EXC-1', 'MIC-EXC-2', 'MIC-TNK-3', 'MIC-TNK-3', 'MIC-SGE-3', 'MIC-RNG-3', 'MIC-RNG-3', 'MIC-CAV-2', 'MIC-SOL-2', 'MIC-SOL-1'],
  },
  {
    id: 'ai_alp_large_tempo',
    faction: 'Alpha',
    tier: 'large',
    tags: ['ranged', 'aggro', 'ap'],
    unitIds: ['ALP-SIG-1', 'ALP-EXC-1', 'ALP-EXC-2', 'ALP-RNG-3', 'ALP-RNG-3', 'ALP-SPC-3', 'ALP-CAV-3', 'ALP-TNK-3', 'ALP-SGE-2', 'ALP-CAV-2'],
  },
  {
    id: 'ai_met_large_shred',
    faction: 'Metty',
    tier: 'large',
    tags: ['aggro', 'ap', 'swarm'],
    unitIds: ['MET-SIG-1', 'MET-EXC-1', 'MET-EXC-2', 'MET-DMG-3', 'MET-DMG-3', 'MET-CAV-3', 'MET-SOL-3', 'MET-TNK-3', 'MET-RNG-3', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'ai_niv_large_cuda',
    faction: 'Nivi',
    tier: 'large',
    tags: ['tall_elite', 'ranged', 'anti_large'],
    unitIds: ['NIV-SIG-1', 'NIV-EXC-1', 'NIV-EXC-2', 'NIV-SPC-3', 'NIV-SGE-3', 'NIV-RNG-3', 'NIV-TNK-3', 'NIV-DMG-3', 'NIV-CAV-1'],
  },
];

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function scoreGoddessCandidate(
  faction: Faction,
  state: GameState,
  enemyFaction: Faction | null,
  difficulty: AIDifficulty
): number {
  const mod = getGoddessMarketModifier(state.lockedMarketState, faction);
  let score = 0;

  // Market buff tier strictly affects Goddess ATK/DEF & starting Hype
  if (mod.buffTier === 'bull_surge') {
    score += 30;
    // High-beta aggro Goddesses snowball fastest on Bull Surge (+2/+2/+1H)
    if (faction === 'Nivi') score += 14;
    if (faction === 'Metty') score += 12;
    if (faction === 'Alpha') score += 6;
  } else if (mod.buffTier === 'green_day') {
    score += 12;
    if (faction === 'Nivi' || faction === 'Metty') score += 5;
  } else if (mod.buffTier === 'red_day') {
    score -= 14;
    if (faction === 'Appla' || faction === 'Micro') score += 6;
  } else if (mod.buffTier === 'bear_crash') {
    score -= 32;
    // Defensive sustain / attrition Goddesses outperform on Bear Crash
    if (faction === 'Appla') score += 14;
    if (faction === 'Micro') score += 12;
  }

  // VIX macro preference: panic/elevated favors consistent Appla/Micro control
  const vix = state.lockedMarketState.vix.regime;
  if (vix === 'panic' || vix === 'elevated') {
    if (faction === 'Appla') score += 6;
    if (faction === 'Micro') score += 5;
    if (faction === 'Nivi') score -= 3;
  } else if (vix === 'calm') {
    if (faction === 'Alpha') score += 5;
    if (faction === 'Nivi') score += 4;
  }

  // Tier identity tuning
  if (state.rules.tier === 'small') {
    if (faction === 'Metty') score += 5;
    if (faction === 'Appla') score += 4;
  } else if (state.rules.tier === 'medium_ranked') {
    if (faction === 'Alpha') score += 5;
    if (faction === 'Appla') score += 5;
    if (faction === 'Micro') score += 4;
  } else {
    if (faction === 'Nivi') score += 5;
    if (faction === 'Alpha') score += 5;
    if (faction === 'Appla') score += 4;
  }

  // Counter-picking against already-revealed opponent Goddess (e.g., P2 pick in skirmish)
  if (isEliteDifficulty(difficulty) && enemyFaction) {
    if (enemyFaction === 'Metty') {
      if (faction === 'Appla') score += 18; // Premium Margins + high DEF + Lockdown Mode
      if (faction === 'Micro') score += 10; // ProPilot slow + Acquisition Binge
    } else if (enemyFaction === 'Appla') {
      if (faction === 'Micro') score += 16; // ProPilot disrupts Elites + Hostile Takeover
      if (faction === 'Alpha') score += 14; // Page Two Banishment deletes costly Elites
    } else if (enemyFaction === 'Micro') {
      if (faction === 'Alpha') score += 15; // CP tempo outpaces attrition
      if (faction === 'Nivi') score += 12; // AI Boom Hype shrugs off ProPilot taxes
    } else if (enemyFaction === 'Alpha') {
      if (faction === 'Metty') score += 14; // Aggressive pressure crushes squishy snipers
      if (faction === 'Nivi') score += 10; // CUDA Lock + Blackwell burst
    } else if (enemyFaction === 'Nivi') {
      if (faction === 'Micro') score += 16; // ProPilot drains Hype right before AI Bust
      if (faction === 'Appla') score += 12; // High DEF absorbs Boom spikes
    }
  }

  // Avoid mirror on standard for matchmaking variety
  if (difficulty === 'standard' && enemyFaction && faction === enemyFaction) {
    score -= 10;
  }

  return score;
}

export function pickSmartGoddess(
  state: GameState,
  player: PlayerId,
  data: CanonicalGameData,
  difficulty: AIDifficulty
): string {
  const forcedFaction =
    player === 'p1' ? state.rules.p1StartingFaction : state.rules.p2StartingFaction;
  if (forcedFaction && data.goddessesByFaction[forcedFaction]) {
    return data.goddessesByFaction[forcedFaction].id;
  }

  const enemy = getOpponent(player);
  const enemyFaction = state.players[enemy].faction;
  const seed = hashString(`${state.matchSeed}:${player}:${state.mapId}:${difficulty}`);

  if (difficulty === 'easy') {
    // Easy provides wide variety with only a subtle tilt toward green/bull factions
    const weights = FACTION_LIST.map((f) => {
      const mod = getGoddessMarketModifier(state.lockedMarketState, f);
      let w = 10;
      if (mod.buffTier === 'bull_surge') w += 4;
      if (mod.buffTier === 'bear_crash') w -= 4;
      if (enemyFaction === f) w -= 2;
      return { faction: f, weight: Math.max(2, w) };
    });
    const total = weights.reduce((acc, x) => acc + x.weight, 0);
    let pick = seed % total;
    for (const item of weights) {
      if (pick < item.weight) {
        return data.goddessesByFaction[item.faction].id;
      }
      pick -= item.weight;
    }
    return data.goddessesByFaction[FACTION_LIST[seed % FACTION_LIST.length]].id;
  }

  const ranked = FACTION_LIST.map((faction) => ({
    faction,
    score: scoreGoddessCandidate(faction, state, enemyFaction, difficulty),
  })).sort(
    (a, b) => b.score - a.score || hashString(`${seed}:${b.faction}`) - hashString(`${seed}:${a.faction}`)
  );

  if (difficulty === 'standard') {
    // Rotate among top 3 contenders for healthy replay variety
    const pool = ranked.slice(0, Math.min(3, ranked.length));
    const chosen = pool[seed % pool.length].faction;
    return data.goddessesByFaction[chosen].id;
  }

  // quant_pro: strictly select optimal scoring Goddess
  return data.goddessesByFaction[ranked[0].faction].id;
}

function getUnitCostUsd(unitId: string, data: CanonicalGameData): number {
  const u = data.unitsById[unitId];
  if (u) return u.cost;
  const s = data.signaturesById[unitId];
  if (s) return s.cost;
  const e = data.executivesById[unitId];
  if (e) return e.cost;
  return 999;
}

function getDraftCents(unitIds: readonly string[], data: CanonicalGameData): number {
  let total = 0;
  for (const id of unitIds) {
    total += Math.round(getUnitCostUsd(id, data) * 100);
  }
  return total;
}

function fillRemainingBudget(
  state: GameState,
  player: PlayerId,
  baseIds: string[],
  faction: Faction,
  data: CanonicalGameData,
  enemyFaction: Faction | null,
  difficulty: AIDifficulty
): string[] {
  const tierCfg = data.config.match_tiers[state.rules.tier];
  const capCents = Math.round(tierCfg.funding_cap_usd * 100);
  const ids = [...baseIds];

  // Trim from lowest-value duplicate/non-core if somehow over cap
  while (!validateDraft(state, player, ids, data).ok && ids.length > 0) {
    ids.pop();
  }

  const avoidFodder =
    isEliteDifficulty(difficulty) &&
    (enemyFaction === 'Metty' || enemyFaction === 'Alpha' || enemyFaction === 'Appla');

  const factionUnits = data.units.units.filter((u) => u.faction === faction);
  const candidates = factionUnits
    .filter((u) => !(avoidFodder && u.class === 'Death Fodder'))
    .sort((a, b) => {
      // Score efficiency toward counter matchups
      const scoreUnit = (u: typeof a) => {
        let s = u.cost * 10;
        if (u.tier === 'Elite') s += 4;
        if (u.class === 'Tank' && (enemyFaction === 'Nivi' || enemyFaction === 'Metty')) s += 6;
        if (u.class === 'Damage Dealer' && enemyFaction === 'Appla') s += 5;
        if (u.class === 'Long Distance' && state.rules.tier !== 'small') s += 3;
        if (u.class === 'Death Fodder' && u.cost === 0 && avoidFodder) s -= 20;
        if (u.class === 'Death Fodder' && enemyFaction === 'Nivi') s += 8; // Trigger AI Bust!
        return s;
      };
      return scoreUnit(b) - scoreUnit(a);
    });

  // Add affordable upgrades until budget or squad cap is reached
  let guard = 0;
  while (guard++ < 25) {
    const spentCents = getDraftCents(ids, data);
    const remCents = capCents - spentCents;
    if (remCents <= 0 || ids.length >= tierCfg.max_squads) break;

    let added = false;
    for (const u of candidates) {
      const costCents = Math.round(u.cost * 100);
      if (costCents > remCents) continue;
      if (u.cost === 0 && avoidFodder) continue;
      if (u.cost === 0 && !isEliteDifficulty(difficulty)) continue;
      const attempt = [...ids, u.id];
      if (validateDraft(state, player, attempt, data).ok) {
        ids.push(u.id);
        added = true;
        break;
      }
    }
    if (!added) break;
  }

  return ids;
}

function buildGreedyLegalFallback(
  state: GameState,
  player: PlayerId,
  faction: Faction,
  data: CanonicalGameData
): string[] {
  const tierCfg = data.config.match_tiers[state.rules.tier];
  const ids: string[] = [];

  // Prefer Signature (if allowed), Executives (if allowed), then base squads
  if (tierCfg.max_signatures > 0) {
    const sig = data.signatures.signatures.find((s) => s.faction === faction);
    if (sig && validateDraft(state, player, [sig.id], data).ok) {
      ids.push(sig.id);
    }
  }
  if (tierCfg.max_executives > 0) {
    const execs = data.executives.executives
      .filter((e) => e.faction === faction)
      .slice(0, tierCfg.max_executives);
    for (const e of execs) {
      const next = [...ids, e.id];
      if (validateDraft(state, player, next, data).ok) {
        ids.push(e.id);
      }
    }
  }
  const basePool = data.units.units
    .filter((u) => u.faction === faction && u.class !== 'Death Fodder')
    .sort((a, b) => b.cost - a.cost);
  for (const u of basePool) {
    const next = [...ids, u.id];
    if (validateDraft(state, player, next, data).ok) {
      ids.push(u.id);
    }
  }
  // Fill remaining space with affordable duplicates
  for (const u of [...basePool].reverse()) {
    for (let k = 0; k < 2; k++) {
      const next = [...ids, u.id];
      if (validateDraft(state, player, next, data).ok) {
        ids.push(u.id);
      }
    }
  }
  return ids;
}

function scoreArchetype(
  arch: DraftArchetype,
  enemyFaction: Faction | null,
  state: GameState
): number {
  let score = 0;
  // Base bonus for spending close to cap (Market Close Tiebreaker #1!)
  const hasTag = (t: DraftArchetype['tags'][number]) => arch.tags.includes(t);

  if (enemyFaction === 'Metty') {
    if (hasTag('tall_elite')) score += 22; // Starve The Algorithm!
    if (hasTag('swarm')) score -= 18;
    if (hasTag('anti_large')) score += 6;
  } else if (enemyFaction === 'Appla') {
    if (hasTag('ap')) score += 18; // Punch through high DEF / Ceramic Shieldwall
    if (hasTag('ranged')) score += 8;
    if (hasTag('swarm')) score -= 10; // Deny Premium Margins!
  } else if (enemyFaction === 'Nivi') {
    if (hasTag('anti_large')) score += 18; // Counter B300-A1 & Cavalry
    if (hasTag('swarm')) score += 10; // Force Round 4/8/12 AI Bust!
  } else if (enemyFaction === 'Alpha') {
    if (hasTag('aggro')) score += 12; // Pressure Monetized Flank / squishy marksmen
    if (hasTag('anti_large')) score += 8;
    if (hasTag('swarm')) score -= 8; // Deny +4 Hype Ad Revenue deaths
  } else if (enemyFaction === 'Micro') {
    if (hasTag('tall_elite')) score += 12; // Fewer stealable basic squads
    if (hasTag('ranged')) score += 8;
  }

  // Terrain-aware adjustment: maps with walls/high ground reward ranged/siege
  const hasHighGround = state.tiles.some((row) => row.includes('high_ground'));
  if (hasHighGround && hasTag('ranged')) score += 6;

  return score;
}

export function draftSmartArmy(
  state: GameState,
  player: PlayerId,
  data: CanonicalGameData,
  difficulty: AIDifficulty
): string[] {
  const faction: Faction = state.players[player].faction ?? 'Appla';
  const tier: MatchTierId = state.rules.tier;
  const enemy = getOpponent(player);
  const enemyFaction = state.players[enemy].faction;
  const seed = hashString(`${state.matchSeed}:${player}:${faction}:${tier}:${difficulty}`);

  const preset = getPresetFor(faction, tier);
  const pool: DraftArchetype[] = [
    {
      id: preset.id,
      faction: preset.faction,
      tier: preset.tier,
      tags: ['control', 'tall_elite'] as DraftArchetype['tags'],
      unitIds: [...preset.unitIds],
    },
    ...EXTRA_ARCHETYPES.filter((a) => a.faction === faction && a.tier === tier),
  ].filter((a) => validateDraft(state, player, a.unitIds, data).ok);

  if (pool.length === 0) {
    return buildGreedyLegalFallback(state, player, faction, data);
  }

  if (difficulty === 'easy') {
    const picked = pool[seed % pool.length];
    // Casual play: occasionally drop a weak unit or keep preset slightly under-optimized
    let ids = [...picked.unitIds];
    if (seed % 3 === 0 && ids.length >= 5) {
      // Replace one elite/expensive base unit with a lower-tier unit for natural Easy variety
      const swapIdx = ids.findIndex((id) => {
        const u = data.unitsById[id];
        return u && u.tier === 'Elite' && u.class !== 'Death Fodder';
      });
      if (swapIdx >= 0) {
        const orig = data.unitsById[ids[swapIdx]];
        const cheaper = data.units.units.find(
          (u) =>
            u.faction === faction &&
            u.tier === 'Basic' &&
            u.class !== 'Death Fodder' &&
            u.cost < (orig?.cost ?? 0)
        );
        if (cheaper) {
          const attempt = [...ids];
          attempt[swapIdx] = cheaper.id;
          if (validateDraft(state, player, attempt, data).ok) {
            ids = attempt;
          }
        }
      }
    }
    if (validateDraft(state, player, ids, data).ok) return ids;
    return [...preset.unitIds];
  }

  if (difficulty === 'standard') {
    const picked = pool[seed % pool.length];
    const filled = fillRemainingBudget(
      state,
      player,
      picked.unitIds,
      faction,
      data,
      enemyFaction,
      difficulty
    );
    if (validateDraft(state, player, filled, data).ok) return filled;
    return [...picked.unitIds];
  }

  // quant_pro: evaluate all legal archetypes, optimize remaining budget, maximize tiebreaker $
  const tierCfg = data.config.match_tiers[tier];
  const capCents = Math.round(tierCfg.funding_cap_usd * 100);
  let bestIds: string[] = [...pool[0].unitIds];
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const arch of pool) {
    const filled = fillRemainingBudget(
      state,
      player,
      arch.unitIds,
      faction,
      data,
      enemyFaction,
      difficulty
    );
    if (!validateDraft(state, player, filled, data).ok) continue;

    const spentCents = getDraftCents(filled, data);
    const budgetEfficiency = (spentCents / Math.max(1, capCents)) * 20;
    const count = filled.length;
    let extra = 0;

    // Penalize excessive fodder feeding Metty/Alpha/Appla
    const fodderCount = filled.filter((id) => data.unitsById[id]?.class === 'Death Fodder').length;
    if (enemyFaction === 'Metty' || enemyFaction === 'Alpha') {
      extra -= fodderCount * 6;
    } else if (enemyFaction === 'Nivi') {
      extra += count * 1.5; // Pressure AI Bust count check
    }

    // Check synergy bonuses (Exec + Sig count)
    const execCount = filled.filter((id) => Boolean(data.executivesById[id])).length;
    const sigCount = filled.filter((id) => Boolean(data.signaturesById[id])).length;
    extra += execCount * 3 + sigCount * 5;

    const totalScore = scoreArchetype(arch, enemyFaction, state) + budgetEfficiency + extra;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestIds = filled;
    }
  }

  if (validateDraft(state, player, bestIds, data).ok) {
    return bestIds;
  }
  return buildGreedyLegalFallback(state, player, faction, data);
}

// ---------------------------------------------------------------------------
// Formation Deployment AI (Topological/Staging Emission — Zero OCCUPIED Errors)
// ---------------------------------------------------------------------------

function getDeployRowBounds(state: GameState, player: PlayerId): [number, number] {
  if (player === 'p2') return [0, 2];
  return [state.rows - 3, state.rows - 1];
}

function getDeployRowsFrontToBack(state: GameState, player: PlayerId): number[] {
  if (player === 'p2') return [2, 1, 0];
  return [state.rows - 3, state.rows - 2, state.rows - 1];
}

function isHazardTile(tileType: string | null): boolean {
  return (
    tileType === 'hazard_cable_pit' ||
    tileType === 'hazard_server_vent' ||
    tileType === 'hazard_litigation' ||
    tileType === 'hazard_construction' ||
    tileType === 'hazard_volatility_rift'
  );
}

function isFootprintLegalInDeploy(
  state: GameState,
  player: PlayerId,
  footprint: '1x1' | '2x2',
  x: number,
  y: number,
  occupied: Set<string>
): boolean {
  const [minRow, maxRow] = getDeployRowBounds(state, player);
  const anchorFlank = getFlankForX(x, state.flankColumns);
  const tiles = getFootprintTiles(x, y, footprint);

  for (const t of tiles) {
    if (t.x < 0 || t.y < 0 || t.x >= state.cols || t.y >= state.rows) return false;
    if (t.y < minRow || t.y > maxRow) return false;
    // 2x2 Signature must lie completely within a single flank at deployment
    if (footprint === '2x2' && getFlankForX(t.x, state.flankColumns) !== anchorFlank) {
      return false;
    }
    const tileType = getEffectiveTileType(state, t.x, t.y);
    if (tileType === 'river' || tileType === 'wall') return false;
    if (occupied.has(`${t.x},${t.y}`)) return false;
  }
  return true;
}

function getNearestEpDist(state: GameState, x: number, y: number, flank: FlankIndex): number {
  let best = 999;
  for (const ep of state.exchangePoints) {
    // Strongly favor Exchange Points inside the same flank
    const penalty = ep.flank === flank ? 0 : 4;
    for (const t of ep.tiles) {
      const d = Math.abs(t.x - x) + Math.abs(t.y - y) + penalty;
      if (d < best) best = d;
    }
  }
  return best;
}

function isBlockedByImmediateWall(
  state: GameState,
  player: PlayerId,
  x: number,
  y: number
): boolean {
  if (!state.rules.enableV11Terrain) return false;
  const dir = player === 'p2' ? 1 : -1;
  for (let step = 1; step <= 3; step++) {
    const ty = y + dir * step;
    if (ty < 0 || ty >= state.rows) break;
    if (getEffectiveTileType(state, x, ty) === 'wall') return true;
  }
  return false;
}

function scoreDeployTile(
  state: GameState,
  player: PlayerId,
  unit: UnitInstance,
  x: number,
  y: number,
  preferredFlank: FlankIndex,
  difficulty: AIDifficulty,
  flankCounts: [number, number, number]
): number {
  const rowsF2B = getDeployRowsFrontToBack(state, player);
  const rowRank = rowsF2B.indexOf(y); // 0 = front, 1 = mid, 2 = back
  const anchorFlank = getFlankForX(x, state.flankColumns);
  const tiles = getFootprintTiles(x, y, unit.footprint);

  let score = 0;

  // Flank preference
  if (anchorFlank === preferredFlank) {
    score += 12;
  } else if (isEliteDifficulty(difficulty)) {
    score -= 4;
  }

  // Spread units across flanks so none are completely abandoned
  if (flankCounts[anchorFlank] === 0 && unit.roleCategory !== 'goddess') {
    score += 5;
  }

  // Row role preferences
  const isFrontline =
    unit.unitClass === 'Tank' ||
    unit.unitClass === 'Soldier' ||
    unit.unitClass === 'Damage Dealer' ||
    unit.unitClass === 'Death Fodder' ||
    unit.unitClass === 'Signature';
  const isBackline =
    unit.roleCategory === 'goddess' ||
    unit.unitClass === 'Siege' ||
    unit.unitClass === 'Long Distance';
  const isFast = unit.unitClass === 'Fast Mover';

  if (unit.roleCategory === 'goddess') {
    // Always protect Goddess in back row
    score += rowRank === 2 ? 22 : rowRank === 1 ? 6 : -14;
  } else if (unit.unitClass === 'Siege') {
    score += rowRank === 2 ? 16 : rowRank === 1 ? 6 : -8;
  } else if (unit.unitClass === 'Long Distance') {
    score += rowRank === 2 ? 10 : rowRank === 1 ? 12 : -2;
  } else if (unit.roleCategory === 'executive') {
    score += rowRank === 1 ? 10 : rowRank === 2 ? 8 : 0;
  } else if (unit.unitClass === 'Special Forces') {
    score += rowRank === 0 ? 9 : rowRank === 1 ? 10 : 1;
  } else if (isFast) {
    score += rowRank === 0 ? 15 : rowRank === 1 ? 6 : -2;
  } else if (isFrontline) {
    score += rowRank === 0 ? 14 : rowRank === 1 ? 6 : -4;
  }

  // Terrain evaluation across footprint tiles
  for (const t of tiles) {
    const tt = getEffectiveTileType(state, t.x, t.y);
    if (isHazardTile(tt)) {
      score -= difficulty === 'easy' ? 8 : 30;
    } else if (tt === 'road') {
      // Road gives +1 start-of-turn MOV! Huge for rushers & frontline!
      if (isFast) score += 9;
      else if (unit.roleCategory === 'goddess' || isBackline) score += 1;
      else score += 4;
    } else if (tt === 'rubble') {
      if (difficulty !== 'easy') {
        score += unit.roleCategory === 'goddess' ? 7 : isBackline || unit.unitClass === 'Tank' ? 6 : 4;
      }
    } else if (tt === 'grove') {
      if (difficulty !== 'easy') {
        score += unit.roleCategory === 'goddess' ? 5 : isBackline ? 4 : 3;
      }
    } else if (tt === 'high_ground') {
      if (difficulty !== 'easy') {
        if (unit.unitClass === 'Long Distance' || unit.unitClass === 'Siege' || unit.unitClass === 'Special Forces') {
          score += 11;
        } else if (unit.roleCategory === 'goddess') {
          score += 5;
        } else {
          score += 4;
        }
      }
    }
  }

  // Non-Siege ranged units shouldn't stare straight into a wall pillar
  if (
    difficulty !== 'easy' &&
    unit.unitClass === 'Long Distance' &&
    isBlockedByImmediateWall(state, player, x, y)
  ) {
    score -= 9;
  }

  // Proximity to Exchange Points inside this flank
  if (difficulty !== 'easy' && !isBackline) {
    const epDist = getNearestEpDist(state, x, y, anchorFlank);
    score -= epDist * (isFast ? 0.85 : 0.45);
  }

  // Keep frontliners slightly closer to flank center column for flexibility
  const [cStart, cEnd] = state.flankColumns[anchorFlank];
  const fMid = (cStart + cEnd) / 2;
  score -= Math.abs(x - fMid) * 0.25;

  // Deterministic tie-breaker (easy adds mild positional looseness)
  if (difficulty === 'easy') {
    score += (hashString(`${state.matchSeed}:${unit.instanceId}:${x},${y}`) % 9) - 4;
  } else {
    // Prefer units with Anti-Large or High DEF holding exact frontline columns
    if (hasTrait(unit, 'Anti-large') && rowRank === 0) score += 2;
  }

  return score;
}

/**
 * Emits sequential `PLACE_UNIT` instructions from `current` positions to `targets`
 * resolving swap cycles via temporary free legal tiles so ZERO `OCCUPIED` errors occur.
 */
function buildCollisionFreePlacementSequence(
  state: GameState,
  player: PlayerId,
  targets: Map<string, GridPos>
): Array<{ unitId: string; x: number; y: number }> {
  const emissions: Array<{ unitId: string; x: number; y: number }> = [];
  const aliveUnits = Object.values(state.units).filter((u) => u.alive);
  const myUnits = new Map<string, UnitInstance>();
  const currentPos = new Map<string, GridPos>();
  const tileOwner = new Map<string, string>();

  const setOcc = (uid: string, x: number, y: number, fp: '1x1' | '2x2') => {
    for (const t of getFootprintTiles(x, y, fp)) {
      tileOwner.set(`${t.x},${t.y}`, uid);
    }
  };
  const clearOcc = (uid: string, x: number, y: number, fp: '1x1' | '2x2') => {
    for (const t of getFootprintTiles(x, y, fp)) {
      const k = `${t.x},${t.y}`;
      if (tileOwner.get(k) === uid) tileOwner.delete(k);
    }
  };
  const isFreeFor = (uid: string, x: number, y: number, fp: '1x1' | '2x2'): boolean => {
    const [minRow, maxRow] = getDeployRowBounds(state, player);
    const anchorFlank = getFlankForX(x, state.flankColumns);
    for (const t of getFootprintTiles(x, y, fp)) {
      if (t.x < 0 || t.y < 0 || t.x >= state.cols || t.y >= state.rows) return false;
      if (t.y < minRow || t.y > maxRow) return false;
      if (fp === '2x2' && getFlankForX(t.x, state.flankColumns) !== anchorFlank) return false;
      const tt = getEffectiveTileType(state, t.x, t.y);
      if (tt === 'river' || tt === 'wall') return false;
      const holder = tileOwner.get(`${t.x},${t.y}`);
      if (holder !== undefined && holder !== uid) return false;
    }
    return true;
  };

  for (const u of aliveUnits) {
    setOcc(u.instanceId, u.x, u.y, u.footprint);
    if (u.owner === player) {
      myUnits.set(u.instanceId, u);
      currentPos.set(u.instanceId, { x: u.x, y: u.y });
    }
  }

  const pending = new Set<string>();
  for (const [uid, dst] of targets.entries()) {
    const cur = currentPos.get(uid);
    if (cur && (cur.x !== dst.x || cur.y !== dst.y)) {
      pending.add(uid);
    }
  }

  const [minRow, maxRow] = getDeployRowBounds(state, player);
  let guard = pending.size * 6 + 32;

  while (pending.size > 0 && guard-- > 0) {
    let movedOne = false;

    // 1. Place any unit whose final target is currently clear
    for (const uid of pending) {
      const u = myUnits.get(uid)!;
      const dst = targets.get(uid)!;
      if (isFreeFor(uid, dst.x, dst.y, u.footprint)) {
        const cur = currentPos.get(uid)!;
        clearOcc(uid, cur.x, cur.y, u.footprint);
        setOcc(uid, dst.x, dst.y, u.footprint);
        currentPos.set(uid, { x: dst.x, y: dst.y });
        emissions.push({ unitId: uid, x: dst.x, y: dst.y });
        pending.delete(uid);
        movedOne = true;
        break;
      }
    }

    if (movedOne) continue;

    // 2. Break cycle by temporarily parking one blocked unit on an open deploy tile
    // Prefer moving 1x1 units into staging spots (easier to fit than 2x2)
    const orderedPending = Array.from(pending).sort((a, b) => {
      const ua = myUnits.get(a)!;
      const ub = myUnits.get(b)!;
      if (ua.footprint !== ub.footprint) return ua.footprint === '1x1' ? -1 : 1;
      return a.localeCompare(b);
    });

    let brokeCycle = false;
    for (const uid of orderedPending) {
      const u = myUnits.get(uid)!;
      const cur = currentPos.get(uid)!;
      for (let ry = minRow; ry <= maxRow && !brokeCycle; ry++) {
        for (let rx = 0; rx < state.cols && !brokeCycle; rx++) {
          if (rx === cur.x && ry === cur.y) continue;
          if (isFreeFor(uid, rx, ry, u.footprint)) {
            clearOcc(uid, cur.x, cur.y, u.footprint);
            setOcc(uid, rx, ry, u.footprint);
            currentPos.set(uid, { x: rx, y: ry });
            emissions.push({ unitId: uid, x: rx, y: ry });
            brokeCycle = true;
          }
        }
      }
      if (brokeCycle) break;
    }

    if (!brokeCycle) {
      break;
    }
  }

  return emissions;
}

export function deploySmartUnits(
  state: GameState,
  player: PlayerId,
  _data: CanonicalGameData,
  difficulty: AIDifficulty
): Array<{ unitId: string; x: number; y: number }> {
  const myUnits = Object.values(state.units)
    .filter((u) => u.owner === player && u.alive)
    .sort((a, b) => {
      // Place 2x2 Signatures FIRST so they always reserve valid single-flank pads
      if (a.footprint !== b.footprint) return a.footprint === '2x2' ? -1 : 1;
      // Place Goddess next on optimal protected Bravery flank
      if (a.roleCategory === 'goddess') return -1;
      if (b.roleCategory === 'goddess') return 1;
      // Executives near core synergies
      if (a.roleCategory === 'executive' && b.roleCategory !== 'executive') return -1;
      if (b.roleCategory === 'executive' && a.roleCategory !== 'executive') return 1;
      // High-value units get terrain priority
      return b.cost - a.cost || a.instanceId.localeCompare(b.instanceId);
    });

  // Determine strategic flank assignment for every unit
  // Center flank (1) holds the 2x2 Exchange Point and offers dual-flank pivoting
  const desiredFlank = new Map<string, FlankIndex>();
  const flankOrder: FlankIndex[] = [1, 0, 2];
  let strongPushFlank: FlankIndex = 1;
  if (isEliteDifficulty(difficulty)) {
    const flankSeed = hashString(`${state.matchSeed}:${player}:push`);
    strongPushFlank = flankSeed % 3 === 0 ? 0 : flankSeed % 3 === 1 ? 2 : 1;
  }

  const flankBuckets: [number, number, number] = [0, 0, 0];
  let nonAnchorIdx = 0;

  // Assign Signatures & Goddess & Executives intentionally first
  for (const u of myUnits) {
    if (u.footprint === '2x2') {
      desiredFlank.set(u.instanceId, 1);
      flankBuckets[1] += 1;
    } else if (u.roleCategory === 'goddess') {
      // Put Goddess in center or strong push flank to amplify Bravery ATK aura!
      const gf: FlankIndex = isEliteDifficulty(difficulty) ? strongPushFlank : 1;
      desiredFlank.set(u.instanceId, gf);
      flankBuckets[gf] += 1;
    } else if (u.roleCategory === 'executive') {
      // Key synergy Executives sit with center/main army
      const ef: FlankIndex =
        u.defId === 'APP-EXC-2' || u.defId === 'NIV-EXC-2' || u.defId === 'MET-EXC-2'
          ? 1
          : flankOrder[nonAnchorIdx++ % 3];
      desiredFlank.set(u.instanceId, ef);
      flankBuckets[ef] += 1;
    } else if (u.unitClass === 'Long Distance' || u.unitClass === 'Siege') {
      // Support ranged/siege in Center or push flank
      const rf: FlankIndex = nonAnchorIdx++ % 2 === 0 ? 1 : strongPushFlank;
      desiredFlank.set(u.instanceId, rf);
      flankBuckets[rf] += 1;
    } else {
      // Balance melee/fast movers evenly across West / Center / East
      const leastFlank = ([0, 1, 2] as FlankIndex[]).sort(
        (a, b) => flankBuckets[a] - flankBuckets[b] || (a === 1 ? -1 : 1)
      )[0];
      desiredFlank.set(u.instanceId, leastFlank);
      flankBuckets[leastFlank] += 1;
    }
  }

  // Reserve enemy tiles (never overlap enemy pieces)
  const targetOccupied = new Set<string>();
  for (const other of Object.values(state.units)) {
    if (!other.alive || other.owner === player) continue;
    for (const t of getFootprintTiles(other.x, other.y, other.footprint)) {
      targetOccupied.add(`${t.x},${t.y}`);
    }
  }

  const [minRow, maxRow] = getDeployRowBounds(state, player);
  const targets = new Map<string, GridPos>();
  const placedFlankCounts: [number, number, number] = [0, 0, 0];

  for (const u of myUnits) {
    const prefFlank = desiredFlank.get(u.instanceId) ?? 1;
    let bestPos: GridPos | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let y = minRow; y <= maxRow; y++) {
      for (let x = 0; x < state.cols; x++) {
        if (!isFootprintLegalInDeploy(state, player, u.footprint, x, y, targetOccupied)) {
          continue;
        }
        const sc = scoreDeployTile(
          state,
          player,
          u,
          x,
          y,
          prefFlank,
          difficulty,
          placedFlankCounts
        );
        if (sc > bestScore) {
          bestScore = sc;
          bestPos = { x, y };
        }
      }
    }

    if (bestPos) {
      targets.set(u.instanceId, bestPos);
      for (const t of getFootprintTiles(bestPos.x, bestPos.y, u.footprint)) {
        targetOccupied.add(`${t.x},${t.y}`);
      }
      placedFlankCounts[getFlankForX(bestPos.x, state.flankColumns)] += 1;
    }
  }

  return buildCollisionFreePlacementSequence(state, player, targets);
}
