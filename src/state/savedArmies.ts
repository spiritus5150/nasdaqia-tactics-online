/**
 * Nasdaqia Tactics Online v1 — Saved Custom Armies (`localStorage` + Share Codes)
 * Stores up to 20 custom rosters under `nasdaqia_saved_armies_v1`.
 */

import { FACTION_LIST, mergeSavedArmies } from '../core';
import type { CanonicalGameData, Faction, MatchTierId, UnitClass } from '../core';

export const SAVED_ARMIES_STORAGE_KEY = 'nasdaqia_saved_armies_v1';
export const MAX_SAVED_ARMIES = 20;
export const MAX_CUSTOM_BUILDS_PER_GODDESS = 3;
export const MAX_ARMY_NAME_LEN = 48;
export const MAX_ARMY_UNITS = 32;
export const MAX_UNIT_ID_LEN = 32;

const VALID_FACTIONS = new Set<string>(FACTION_LIST);
const VALID_TIERS = new Set<string>(['small', 'medium_ranked', 'large']);

function isValidFaction(value: unknown): value is Faction {
  return typeof value === 'string' && VALID_FACTIONS.has(value);
}

function isValidTier(value: unknown): value is MatchTierId {
  return typeof value === 'string' && VALID_TIERS.has(value);
}

function sanitizeArmyName(raw: unknown, fallbackFaction: Faction): string {
  if (typeof raw !== 'string') return `${fallbackFaction} Roster`;
  const trimmed = raw.trim().slice(0, MAX_ARMY_NAME_LEN);
  return trimmed || `${fallbackFaction} Roster`;
}

function sanitizeUnitIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > MAX_UNIT_ID_LEN) continue;
    out.push(trimmed);
    if (out.length >= MAX_ARMY_UNITS) break;
  }
  return out;
}

export interface SavedArmy {
  id: string;
  name: string;
  faction: Faction;
  tier: MatchTierId;
  unitIds: string[];
  updatedAtIso: string;
}

export interface SaveCustomBuildResult {
  ok: boolean;
  error?: string;
  saved?: SavedArmy;
  armies: SavedArmy[];
}

function normalizeSavedArmiesArray(raw: unknown): SavedArmy[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedArmy[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<SavedArmy>;
    if (
      typeof candidate.id !== 'string' ||
      !candidate.id.trim() ||
      typeof candidate.name !== 'string' ||
      !isValidFaction(candidate.faction) ||
      !isValidTier(candidate.tier) ||
      !Array.isArray(candidate.unitIds)
    ) {
      continue;
    }
    out.push({
      id: candidate.id.trim().slice(0, 64),
      name: sanitizeArmyName(candidate.name, candidate.faction),
      faction: candidate.faction,
      tier: candidate.tier,
      unitIds: sanitizeUnitIds(candidate.unitIds),
      updatedAtIso:
        typeof candidate.updatedAtIso === 'string' && candidate.updatedAtIso.trim()
          ? candidate.updatedAtIso.slice(0, 40)
          : new Date(0).toISOString(),
    });
  }
  return out.slice(0, MAX_SAVED_ARMIES);
}

export function getSavedArmiesForFaction(
  armies: readonly SavedArmy[],
  faction: Faction
): SavedArmy[] {
  return armies.filter((a) => a.faction === faction).slice(0, MAX_CUSTOM_BUILDS_PER_GODDESS);
}

export function getSavedArmiesForFactionAndTier(
  armies: readonly SavedArmy[],
  faction: Faction,
  tier: MatchTierId
): SavedArmy[] {
  return getSavedArmiesForFaction(armies, faction).filter((a) => a.tier === tier);
}

export function parseSavedArmiesJson(json: string): SavedArmy[] {
  if (typeof json !== 'string' || !json.trim()) return [];
  try {
    return normalizeSavedArmiesArray(JSON.parse(json));
  } catch {
    return [];
  }
}

export function loadSavedArmies(): SavedArmy[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SAVED_ARMIES_STORAGE_KEY);
    if (!raw) return [];
    return normalizeSavedArmiesArray(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveArmiesList(armies: readonly SavedArmy[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const normalized = normalizeSavedArmiesArray(armies);
    window.localStorage.setItem(
      SAVED_ARMIES_STORAGE_KEY,
      JSON.stringify(normalized.slice(0, MAX_SAVED_ARMIES))
    );
  } catch {
    // Ignore quota errors
  }
}

export function mergeAndPersistSavedArmies(cloudArmies: readonly SavedArmy[]): SavedArmy[] {
  const merged = mergeSavedArmies(loadSavedArmies(), normalizeSavedArmiesArray(cloudArmies));
  saveArmiesList(merged);
  return merged;
}

export function saveCustomGoddessBuild(
  army: Omit<SavedArmy, 'id' | 'updatedAtIso'> & { id?: string }
): SaveCustomBuildResult {
  const existing = loadSavedArmies();
  if (!isValidFaction(army.faction) || !isValidTier(army.tier)) {
    return { ok: false, error: 'Invalid faction or match tier.', armies: existing };
  }
  const existingMatch = army.id
    ? existing.find((a) => a.id === army.id && a.faction === army.faction)
    : undefined;
  const factionCount = existing.filter((a) => a.faction === army.faction).length;
  if (!existingMatch && factionCount >= MAX_CUSTOM_BUILDS_PER_GODDESS) {
    return {
      ok: false,
      error: `You can save up to ${MAX_CUSTOM_BUILDS_PER_GODDESS} custom builds per Goddess. Select an existing slot to overwrite or delete one first.`,
      armies: existing,
    };
  }
  const id = (
    existingMatch?.id ??
    army.id ??
    `army_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  ).slice(0, 64);
  const entry: SavedArmy = {
    id,
    name: sanitizeArmyName(army.name, army.faction),
    faction: army.faction,
    tier: army.tier,
    unitIds: sanitizeUnitIds(army.unitIds),
    updatedAtIso: new Date().toISOString(),
  };
  const next = [entry, ...existing.filter((a) => a.id !== id)].slice(0, MAX_SAVED_ARMIES);
  saveArmiesList(next);
  return { ok: true, saved: entry, armies: next };
}

export function upsertSavedArmy(army: Omit<SavedArmy, 'id' | 'updatedAtIso'> & { id?: string }): SavedArmy[] {
  return saveCustomGoddessBuild(army).armies;
}

export function deleteSavedArmy(id: string): SavedArmy[] {
  const next = loadSavedArmies().filter((a) => a.id !== id);
  saveArmiesList(next);
  return next;
}

export function encodeArmyCode(army: Pick<SavedArmy, 'name' | 'faction' | 'tier' | 'unitIds'>): string {
  const json = JSON.stringify({
    v: 1,
    n: army.name.slice(0, MAX_ARMY_NAME_LEN),
    f: army.faction,
    t: army.tier,
    u: sanitizeUnitIds(army.unitIds),
  });
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeArmyCode(code: string): Omit<SavedArmy, 'id' | 'updatedAtIso'> | null {
  const clean = code.trim();
  if (!clean || clean.length > 8192) return null;
  try {
    // Allow raw JSON paste as well
    if (clean.startsWith('{')) {
      const obj = JSON.parse(clean) as Partial<SavedArmy>;
      if (isValidFaction(obj.faction) && isValidTier(obj.tier) && Array.isArray(obj.unitIds)) {
        return {
          name: sanitizeArmyName(obj.name ?? `${obj.faction} Imported`, obj.faction),
          faction: obj.faction,
          tier: obj.tier,
          unitIds: sanitizeUnitIds(obj.unitIds),
        };
      }
      return null;
    }
    const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      n?: unknown;
      f?: unknown;
      t?: unknown;
      u?: unknown;
    };
    if (!isValidFaction(parsed.f) || !isValidTier(parsed.t) || !Array.isArray(parsed.u)) {
      return null;
    }
    return {
      name: sanitizeArmyName(parsed.n ?? `${parsed.f} Imported`, parsed.f),
      faction: parsed.f,
      tier: parsed.t,
      unitIds: sanitizeUnitIds(parsed.u),
    };
  } catch {
    return null;
  }
}

export interface ArmyAnalytics {
  totalCost: number;
  squadCount: number;
  execCount: number;
  sigCount: number;
  fodderCount: number;
  costBuckets: number[]; // indices 0..10+ representing $0..$10+
  classCounts: Partial<Record<UnitClass, number>>;
  synergies: Array<{ label: string; ok: boolean; hint: string }>;
}

export function analyzeArmyRoster(
  unitIds: string[],
  data: CanonicalGameData
): ArmyAnalytics {
  let totalCost = 0;
  let squadCount = 0;
  let execCount = 0;
  let sigCount = 0;
  let fodderCount = 0;
  const costBuckets = new Array(11).fill(0);
  const classCounts: Partial<Record<UnitClass, number>> = {};

  let hasLongRange = false;
  let hasHealClosingBellRisk = false;
  let hasArmorPierce = false;
  let hasAntiLarge = false;
  let hasSkyTag = false;
  let hasWebCrawl = false;

  for (const id of unitIds) {
    const u = data.unitsById[id];
    const ex = data.executivesById[id];
    const sig = data.signaturesById[id];
    const def = u ?? ex ?? sig;
    if (!def) continue;

    totalCost += def.cost;
    const bucket = Math.min(10, Math.max(0, Math.floor(def.cost)));
    costBuckets[bucket]++;
    classCounts[def.class] = (classCounts[def.class] ?? 0) + 1;

    if (u) {
      squadCount++;
      if (u.class === 'Death Fodder') fodderCount++;
      if (u.class === 'Long Distance' || u.class === 'Siege') hasLongRange = true;
    } else if (ex) {
      execCount++;
      if (ex.id === 'APP-EXC-2') hasSkyTag = true;
      if (ex.id === 'APP-EXC-1' || ex.id === 'NIV-EXC-1' || ex.id === 'MIC-EXC-2') {
        hasHealClosingBellRisk = true;
      }
    } else if (sig) {
      sigCount++;
      if (sig.id === 'ALP-SIG-1') hasWebCrawl = true;
      if (sig.id === 'NIV-SIG-1') hasHealClosingBellRisk = true;
    }

    if (def.traits.some((t) => /\bap\b|armor[- ]?pierc/i.test(t))) hasArmorPierce = true;
    if (def.traits.some((t) => /anti[- ]?large/i.test(t))) hasAntiLarge = true;
  }

  const synergies: ArmyAnalytics['synergies'] = [
    {
      label: 'Armor-Piercing Answer',
      ok: hasArmorPierce,
      hint: hasArmorPierce ? 'Can punch through high-DEF Tanks.' : 'Consider AP vs. Tank walls.',
    },
    {
      label: 'Anti-Large Check',
      ok: hasAntiLarge,
      hint: hasAntiLarge ? 'Bonus vs. 2×2 Signatures.' : 'Add Anti-Large for Medium/Large.',
    },
    {
      label: 'Closing Bell Heal Caution',
      ok: !hasHealClosingBellRisk,
      hint: hasHealClosingBellRisk
        ? 'Heals lock during the final 4 rounds (Closing Bell).'
        : 'No Closing-Bell-locked Exec/Sig heal.',
    },
  ];
  if (hasSkyTag) {
    synergies.push({
      label: 'SkyTag + Long Range',
      ok: hasLongRange,
      hint: hasLongRange ? 'Great synergy revealing fog targets!' : 'Pair Craigy with Ranged/Siege.',
    });
  }
  if (hasWebCrawl) {
    synergies.push({
      label: 'Web Crawling Flank Tempo',
      ok: squadCount >= 4,
      hint: 'Alpha Bot waives flank tolls & generates Hype.',
    });
  }

  return {
    totalCost: Math.round(totalCost * 100) / 100,
    squadCount,
    execCount,
    sigCount,
    fodderCount,
    costBuckets,
    classCounts,
    synergies,
  };
}
