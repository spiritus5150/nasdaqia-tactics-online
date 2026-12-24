import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  classifyVixRegime,
  resolveBoardAtmosphere,
  getTileAmbientFx,
} from '../../src/render/boardAtmosphere.js';

const themes = JSON.parse(
  fs.readFileSync(new URL('../../public/data/board_themes.json', import.meta.url), 'utf8')
);
const EXPECTED_MAPS = [
  'large_fab_foundry',
  'medium_antitrust_canyon',
  'small_data_center_bridges',
  'large_metaverse_plaza',
  'large_wall_street_corridor',
  'medium_cloud_campus',
  'medium_ipo_trading_floor',
  'small_garage_startup',
  'small_silicon_strip',
];

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

test('Schema: all 9 canonical Handoff v1.2 maps present with required tokens', () => {
  for (const id of EXPECTED_MAPS) {
    const b = themes.boards[id];
    assert.ok(b, `Missing board preset: ${id}`);
    assert.ok(typeof b.mood === 'string' && b.mood.length > 0);
    assert.ok(typeof b.rim_highlight === 'string' && b.rim_highlight.startsWith('#'));
    assert.ok(typeof b.surface_gloss === 'number' && b.surface_gloss >= 0 && b.surface_gloss <= 1);
    assert.ok(b.css_filter && typeof b.css_filter.brightness === 'number');
    assert.ok(b.particles && typeof b.particles.objective_glint === 'boolean');
  }
});

test('Schema: all 4 VIX regimes present (calm, normal, elevated, panic)', () => {
  for (const r of ['calm', 'normal', 'elevated', 'panic']) {
    assert.ok(themes.vix_modifiers[r], `Missing VIX regime: ${r}`);
  }
  assert.equal(classifyVixRegime(12), 'calm');
  assert.equal(classifyVixRegime(18), 'normal');
  assert.equal(classifyVixRegime(26), 'elevated');
  assert.equal(classifyVixRegime(40), 'panic');
});

test('Water boards enable riverShimmer; non-water boards keep it off', () => {
  const fab = resolveBoardAtmosphere({ mapId: 'large_fab_foundry', vix: 18, themes });
  const garage = resolveBoardAtmosphere({ mapId: 'small_garage_startup', vix: 18, themes });
  assert.equal(fab.particles.riverShimmer, true);
  assert.equal(garage.particles.riverShimmer, false);
});

test('VIX panic intensifies darkness, rain density, and shimmer speed', () => {
  const calm = resolveBoardAtmosphere({ mapId: 'small_data_center_bridges', vix: 12, themes });
  const panic = resolveBoardAtmosphere({ mapId: 'small_data_center_bridges', vix: 38, themes });
  assert.equal(calm.vixRegime, 'calm');
  assert.equal(panic.vixRegime, 'panic');
  assert.equal(panic.particles.weatherFx, 'storm_rain_streaks');
  assert.ok(panic.particles.rainDensity > calm.particles.rainDensity);
  assert.ok(panic.particles.shimmerSpeedMult > calm.particles.shimmerSpeedMult);
  assert.ok(panic.cssVars['--nq-board-filter'].includes('brightness('));
});

test('FX toggle off disables all lightweight particles cleanly', () => {
  const off = resolveBoardAtmosphere({ mapId: 'large_fab_foundry', vix: 35, themes, fxEnabled: false });
  assert.equal(off.particles.riverShimmer, false);
  assert.equal(off.particles.ventSteam, false);
  assert.equal(off.particles.objectiveGlint, false);
  assert.equal(off.particles.weatherFx, 'none');
  assert.equal(off.particles.rainDensity, 0);
});

test('Tile ambient FX descriptors return shimmer, steam, and gold glint accurately', () => {
  const atmo = resolveBoardAtmosphere({ mapId: 'large_fab_foundry', vix: 24, themes });
  assert.equal(getTileAmbientFx('river', atmo).fx, 'river_shimmer_ripple');
  assert.equal(getTileAmbientFx('hazard_server_vent', atmo).fx, 'vent_steam_wisp');
  assert.equal(getTileAmbientFx('exchange_point', atmo).fx, 'gold_glint_pulse');
  assert.equal(getTileAmbientFx('plain', atmo), null);
});

console.log(`\nALL ${passed}/${passed} Board Polish v1.1 tests PASSED.`);
