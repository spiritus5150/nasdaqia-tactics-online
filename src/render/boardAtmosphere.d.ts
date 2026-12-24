/**
 * TypeScript declarations for boardAtmosphere.js (Board Polish v1.1).
 */

import type { VixRegime } from '../core/types';

export interface VixAtmosphereModifier {
  label: string;
  brightness_delta: number;
  contrast_delta: number;
  saturate_delta: number;
  overlay_tint: string;
  weather_fx: 'none' | 'ambient_only' | 'light_rain_haze' | 'storm_rain_streaks' | string;
  rain_density: number;
  fog_opacity: number;
  shimmer_speed_mult: number;
}

export interface BoardCssFilter {
  brightness: number;
  contrast: number;
  saturate: number;
  hue_rotate_deg?: number;
}

export interface BoardParticlesConfig {
  river_shimmer: boolean;
  vent_steam: boolean;
  objective_glint: boolean;
  ambient_motes: string;
}

export interface BoardThemePreset {
  name: string;
  tier: string;
  has_water: boolean;
  river_tiles: number;
  bridge_tiles: number;
  mood: string;
  css_filter: BoardCssFilter;
  ambient_tint: string;
  rim_highlight: string;
  surface_gloss: number;
  particle_mode: string;
  particles: BoardParticlesConfig;
}

export interface BoardThemesFile {
  schema_version: string;
  pack_id: string;
  title: string;
  vix_modifiers: Record<string, VixAtmosphereModifier>;
  boards: Record<string, BoardThemePreset>;
}

export interface ResolvedBoardParticles {
  riverShimmer: boolean;
  ventSteam: boolean;
  objectiveGlint: boolean;
  ambientMotes: string;
  weatherFx: string;
  rainDensity: number;
  fogOpacity: number;
  shimmerSpeedMult: number;
}

export interface ResolvedBoardAtmosphere {
  mapId: string;
  boardName: string;
  mood: string;
  vixRegime: VixRegime | string;
  cssFilterString: string;
  ambientTint: string;
  vixOverlayTint: string;
  rimHighlight: string;
  surfaceGloss: number;
  particleMode: string;
  particles: ResolvedBoardParticles;
  cssVars: Record<string, string>;
}

export interface TileAmbientFxDescriptor {
  fx: 'river_shimmer_ripple' | 'vent_steam_wisp' | 'gold_glint_pulse';
  speed: number;
  tint: string;
  opacity: number;
}

export interface ResolveBoardAtmosphereOptions {
  mapId?: string;
  vix?: number | VixRegime | string;
  themes: BoardThemesFile;
  fxEnabled?: boolean;
  fxOverrides?: Partial<{
    riverShimmer: boolean;
    ventSteam: boolean;
    objectiveGlint: boolean;
    ambientMotes: string;
  }>;
}

export function classifyVixRegime(vixValue?: number): VixRegime;

export function clamp(val: number, min: number, max: number): number;

export function resolveBoardAtmosphere(
  options?: ResolveBoardAtmosphereOptions
): ResolvedBoardAtmosphere;

export function applyBoardAtmosphereToElement(
  el: HTMLElement | null | undefined,
  resolved: ResolvedBoardAtmosphere | null | undefined
): boolean;

export function getTileAmbientFx(
  tileType: string,
  atmosphere: ResolvedBoardAtmosphere | null | undefined
): TileAmbientFxDescriptor | null;
