/**
 * boardAtmosphere.js — Nasdaqia Tactics Online (Board Polish v1.1)
 * Lightweight drop-in ES6 helper applying per-board CSS/canvas grading,
 * ambient tints, VIX-reactive mood shifts, and toggleable particle FX configs.
 */

export function classifyVixRegime(vixValue = 18) {
  const v = Number(vixValue);
  if (!Number.isFinite(v) || v < 15) return 'calm';
  if (v < 22) return 'normal';
  if (v < 32) return 'elevated';
  return 'panic';
}

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Returns combined board + VIX visual theme tokens ready for CSS/Canvas wiring.
 */
export function resolveBoardAtmosphere({
  mapId,
  vix = 18,
  themes,
  fxEnabled = true,
  fxOverrides = {},
} = {}) {
  const fallbackId = 'small_garage_startup';
  const board = themes?.boards?.[mapId] ?? themes?.boards?.[fallbackId];
  if (!board) {
    throw new Error(`Missing board theme for mapId="${mapId}" and fallback "${fallbackId}"`);
  }
  const regime = typeof vix === 'string' ? vix : classifyVixRegime(vix);
  const mod = themes?.vix_modifiers?.[regime] ?? themes?.vix_modifiers?.normal ?? {
    brightness_delta: 0,
    contrast_delta: 0,
    saturate_delta: 0,
    overlay_tint: 'rgba(0,0,0,0)',
    weather_fx: 'none',
    rain_density: 0,
    fog_opacity: 0,
    shimmer_speed_mult: 1,
  };

  const brightness = Number(clamp(board.css_filter.brightness + mod.brightness_delta, 0.72, 1.25).toFixed(3));
  const contrast = Number(clamp(board.css_filter.contrast + mod.contrast_delta, 0.85, 1.35).toFixed(3));
  const saturate = Number(clamp(board.css_filter.saturate + mod.saturate_delta, 0.65, 1.30).toFixed(3));
  const hueDeg = Number(board.css_filter.hue_rotate_deg || 0);

  const cssFilterString = `brightness(${brightness}) contrast(${contrast}) saturate(${saturate}) hue-rotate(${hueDeg}deg)`;

  const particles = fxEnabled
    ? {
        riverShimmer: fxOverrides.riverShimmer ?? Boolean(board.particles?.river_shimmer),
        ventSteam: fxOverrides.ventSteam ?? Boolean(board.particles?.vent_steam),
        objectiveGlint: fxOverrides.objectiveGlint ?? Boolean(board.particles?.objective_glint),
        ambientMotes: fxOverrides.ambientMotes ?? (board.particles?.ambient_motes || 'none'),
        weatherFx: mod.weather_fx,
        rainDensity: mod.rain_density,
        fogOpacity: mod.fog_opacity,
        shimmerSpeedMult: mod.shimmer_speed_mult,
      }
    : {
        riverShimmer: false,
        ventSteam: false,
        objectiveGlint: false,
        ambientMotes: 'none',
        weatherFx: 'none',
        rainDensity: 0,
        fogOpacity: 0,
        shimmerSpeedMult: 0,
      };

  return {
    mapId: themes?.boards?.[mapId] ? mapId : fallbackId,
    boardName: board.name,
    mood: board.mood,
    vixRegime: regime,
    cssFilterString,
    ambientTint: board.ambient_tint,
    vixOverlayTint: mod.overlay_tint,
    rimHighlight: board.rim_highlight,
    surfaceGloss: board.surface_gloss,
    particleMode: board.particle_mode,
    particles,
    cssVars: {
      '--nq-board-filter': cssFilterString,
      '--nq-ambient-tint': board.ambient_tint,
      '--nq-vix-tint': mod.overlay_tint,
      '--nq-rim-highlight': board.rim_highlight,
      '--nq-surface-gloss': String(board.surface_gloss),
      '--nq-fog-opacity': String(particles.fogOpacity),
    },
  };
}

/**
 * Convenience helper to apply CSS variables directly to a board container element in the browser.
 */
export function applyBoardAtmosphereToElement(el, resolved) {
  if (!el?.style || !resolved?.cssVars) return false;
  for (const [k, v] of Object.entries(resolved.cssVars)) {
    el.style.setProperty(k, v);
  }
  el.dataset.boardTheme = resolved.mapId;
  el.dataset.vixRegime = resolved.vixRegime;
  el.dataset.weatherFx = resolved.particles.weatherFx;
  return true;
}

/**
 * Returns tile-specific lightweight ambient effect descriptor for canvas/DOM overlays.
 */
export function getTileAmbientFx(tileType, atmosphere) {
  const p = atmosphere?.particles;
  if (!p) return null;
  if (tileType === 'river' && p.riverShimmer) {
    return { fx: 'river_shimmer_ripple', speed: p.shimmerSpeedMult, tint: '#7dd3fc', opacity: 0.28 };
  }
  if ((tileType === 'hazard_server_vent' || tileType === 'exhaust') && p.ventSteam) {
    return { fx: 'vent_steam_wisp', speed: 0.75 * p.shimmerSpeedMult, tint: '#e2e8f0', opacity: 0.22 };
  }
  if (tileType === 'exchange_point' && p.objectiveGlint) {
    return { fx: 'gold_glint_pulse', speed: 0.9, tint: '#facc15', opacity: 0.34 };
  }
  return null;
}
