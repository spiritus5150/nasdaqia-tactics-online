/**
 * Nasdaqia Tactics Online v1 — Curated Faction Army Presets
 * Every preset uses exact canonical IDs from `public/data/{units,executives,signatures}.json`
 * and satisfies funding caps, copy limits (<=3), fodder caps (<=4), and Exec/Sig caps.
 */

import type { Faction, MatchTierId } from '../core';

export interface ArmyPreset {
  id: string;
  name: string;
  faction: Faction;
  tier: MatchTierId;
  description: string;
  unitIds: string[];
}

export const ARMY_PRESETS: readonly ArmyPreset[] = [
  // --- SMALL ($24 · 0 Exec · 0 Sig) ---
  {
    id: 'preset_app_small',
    name: 'Cupertino Vanguard',
    faction: 'Appla',
    tier: 'small',
    description: 'High-DEF front line leveraging Premium Margins & Precision strike.',
    unitIds: ['APP-SOL-3', 'APP-TNK-2', 'APP-RNG-2', 'APP-CAV-2', 'APP-DMG-1', 'APP-SOL-1'],
  },
  {
    id: 'preset_mic_small',
    name: 'Redmond Fortress',
    faction: 'Micro',
    tier: 'small',
    description: 'Durable Azure wall contesting Exchange Points for ProPilot attrition.',
    unitIds: ['MIC-TNK-3', 'MIC-SOL-2', 'MIC-RNG-2', 'MIC-CAV-2', 'MIC-DMG-1', 'MIC-FOD-3'],
  },
  {
    id: 'preset_alp_small',
    name: 'Street View Volley',
    faction: 'Alpha',
    tier: 'small',
    description: 'Cover-ignoring marksman fire anchored by fast lane control.',
    unitIds: ['ALP-RNG-3', 'ALP-CAV-2', 'ALP-SOL-2', 'ALP-TNK-2', 'ALP-RNG-1', 'ALP-SOL-1'],
  },
  {
    id: 'preset_met_small',
    name: 'Viral Blitz',
    faction: 'Metty',
    tier: 'small',
    description: 'Aggressive trade tempo feeding The Algorithm death stacks.',
    unitIds: ['MET-DMG-3', 'MET-CAV-2', 'MET-SOL-2', 'MET-DMG-1', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'preset_niv_small',
    name: 'Tensor Skirmish',
    faction: 'Nivi',
    tier: 'small',
    description: 'Elite Special Forces core backed by long-range ray-trace fire.',
    unitIds: ['NIV-SPC-3', 'NIV-RNG-2', 'NIV-TNK-2', 'NIV-CAV-1', 'NIV-SOL-1', 'NIV-FOD-3'],
  },

  // --- MEDIUM RANKED ($48 · 1 Exec · 1 Sig) ---
  {
    id: 'preset_app_med',
    name: 'Keynote Elite',
    faction: 'Appla',
    tier: 'medium_ranked',
    description: 'Rex Studio + Craigy SkyTag recon powering elite Ceramic Shieldwall.',
    unitIds: ['APP-SIG-1', 'APP-EXC-2', 'APP-TNK-3', 'APP-SOL-3', 'APP-RNG-3', 'APP-CAV-2', 'APP-DMG-1'],
  },
  {
    id: 'preset_mic_med',
    name: 'Enterprise Takeover',
    faction: 'Micro',
    tier: 'medium_ranked',
    description: 'Fairwater Behemoth + Asha HypePass+ discounting Hostile Takeover.',
    unitIds: ['MIC-SIG-1', 'MIC-EXC-2', 'MIC-TNK-3', 'MIC-SGE-2', 'MIC-RNG-2', 'MIC-SOL-2', 'MIC-CAV-2', 'MIC-SOL-1'],
  },
  {
    id: 'preset_alp_med',
    name: 'Monetized Tempo',
    faction: 'Alpha',
    tier: 'medium_ranked',
    description: 'Alpha Bot Web Crawling lock + Demmy Zero Privacy + dual Marksmen.',
    unitIds: ['ALP-SIG-1', 'ALP-EXC-2', 'ALP-RNG-3', 'ALP-RNG-3', 'ALP-CAV-2', 'ALP-SGE-2', 'ALP-TNK-2', 'ALP-DMG-1'],
  },
  {
    id: 'preset_met_med',
    name: 'Algorithm Swarm',
    faction: 'Metty',
    tier: 'medium_ranked',
    description: 'Daemon Mini-Daemon generator + Boz Pivot waiving flank tolls.',
    unitIds: ['MET-SIG-1', 'MET-EXC-1', 'MET-CAV-3', 'MET-DMG-2', 'MET-SOL-2', 'MET-TNK-2', 'MET-SOL-1', 'MET-FOD-3'],
  },
  {
    id: 'preset_niv_med',
    name: 'Blackwell Anchor',
    faction: 'Nivi',
    tier: 'medium_ranked',
    description: 'B300-A1 titan + Bucky CUDA Lock-In trapping high-mobility flanks.',
    unitIds: ['NIV-SIG-1', 'NIV-EXC-2', 'NIV-SPC-3', 'NIV-RNG-3', 'NIV-TNK-2', 'NIV-SOL-1', 'NIV-FOD-3', 'NIV-FOD-3'],
  },

  // --- LARGE ($72 · 2 Exec · 1 Sig) ---
  {
    id: 'preset_app_large',
    name: 'Silicon Empire',
    faction: 'Appla',
    tier: 'large',
    description: 'Full Appla C-Suite (Timmy + Craigy) & Rex Studio armored column.',
    unitIds: ['APP-SIG-1', 'APP-EXC-1', 'APP-EXC-2', 'APP-TNK-3', 'APP-SOL-3', 'APP-RNG-3', 'APP-CAV-3', 'APP-DMG-3', 'APP-SGE-2', 'APP-SOL-1'],
  },
  {
    id: 'preset_mic_large',
    name: 'Azure Monopoly',
    faction: 'Micro',
    tier: 'large',
    description: 'Satya + Asha C-Suite synergy backing Behemoth & heavy Siege.',
    unitIds: ['MIC-SIG-1', 'MIC-EXC-1', 'MIC-EXC-2', 'MIC-TNK-3', 'MIC-SGE-3', 'MIC-CAV-3', 'MIC-RNG-3', 'MIC-SOL-3', 'MIC-TNK-2', 'MIC-SOL-2'],
  },
  {
    id: 'preset_alp_large',
    name: 'Search Hegemony',
    faction: 'Alpha',
    tier: 'large',
    description: 'Sundy + Demmy + Alpha Bot commanding all three lanes.',
    unitIds: ['ALP-SIG-1', 'ALP-EXC-1', 'ALP-EXC-2', 'ALP-RNG-3', 'ALP-RNG-3', 'ALP-SPC-3', 'ALP-CAV-3', 'ALP-SGE-2', 'ALP-TNK-3', 'ALP-CAV-2'],
  },
  {
    id: 'preset_met_large',
    name: 'Horizon Onslaught',
    faction: 'Metty',
    tier: 'large',
    description: 'Boz + Mossi Shadowban disruption with relentless Daemon pressure.',
    unitIds: ['MET-SIG-1', 'MET-EXC-1', 'MET-EXC-2', 'MET-DMG-3', 'MET-CAV-3', 'MET-SOL-3', 'MET-SGE-2', 'MET-TNK-2', 'MET-RNG-2', 'MET-SOL-1', 'MET-FOD-3', 'MET-FOD-3'],
  },
  {
    id: 'preset_niv_large',
    name: 'CUDA Singularity',
    faction: 'Nivi',
    tier: 'large',
    description: 'Coletta Guidance + Bucky Lock-In powering B300-A1 hyperscale artillery.',
    unitIds: ['NIV-SIG-1', 'NIV-EXC-1', 'NIV-EXC-2', 'NIV-SPC-3', 'NIV-SGE-3', 'NIV-RNG-3', 'NIV-CAV-2', 'NIV-TNK-3', 'NIV-SOL-2'],
  },
];

export function getPresetFor(faction: Faction, tier: MatchTierId): ArmyPreset {
  const exact = ARMY_PRESETS.find((p) => p.faction === faction && p.tier === tier);
  if (exact) return exact;
  return ARMY_PRESETS.find((p) => p.tier === tier) ?? ARMY_PRESETS[0];
}

export function getPresetsByTier(tier: MatchTierId): ArmyPreset[] {
  return ARMY_PRESETS.filter((p) => p.tier === tier);
}

export function getPresetsByFaction(faction: Faction): ArmyPreset[] {
  return ARMY_PRESETS.filter((p) => p.faction === faction);
}
