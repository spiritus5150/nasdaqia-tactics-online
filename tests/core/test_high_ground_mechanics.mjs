import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createHighGroundTile,
  getHighGroundMoveCost,
  getHighGroundOffenseMods,
  isRangedQualifier,
  canTargetUnitOnHighGround,
  applyStructureHit,
  computeCollapseFallPenalty,
  shouldShowHighGroundBadge,
} from '../../src/core/highGroundMechanics.js';

const rules = JSON.parse(fs.readFileSync(new URL('../../public/data/high_ground_rules.json', import.meta.url), 'utf8'));

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

const plain = { id: 't_plain', type: 'plain', isHighGround: false };
const hgIntact = createHighGroundTile({ id: 't_hg1', theme: 'hg_office', rules });
const hgIntact2 = createHighGroundTile({ id: 't_hg2', theme: 'hg_datacenter', rules });

test('Movement: 2 MOV climb for 1x1 and 2x2 units', () => {
  assert.equal(getHighGroundMoveCost({ fromTile: plain, toTile: hgIntact, unitSize: '1x1', rules }), 2);
  assert.equal(getHighGroundMoveCost({ fromTile: plain, toTile: hgIntact, unitSize: '2x2', rules }), 2);
});

test('Movement: 2 MOV exit/escape off high ground', () => {
  assert.equal(getHighGroundMoveCost({ fromTile: hgIntact, toTile: plain, unitSize: '1x1', rules }), 2);
  assert.equal(getHighGroundMoveCost({ fromTile: hgIntact, toTile: plain, unitSize: '2x2', rules }), 2);
});

test('Movement: normal cost between two high-ground tiles or ground-to-ground', () => {
  assert.equal(getHighGroundMoveCost({ fromTile: hgIntact, toTile: hgIntact2, baseTileCost: 1, rules }), 1);
  assert.equal(getHighGroundMoveCost({ fromTile: plain, toTile: plain, baseTileCost: 1, rules }), 1);
});

test('Offense: ranged units from high ground get +1 Range, +5% Hit, +1 vision, overlook cover', () => {
  for (const unit of [
    { type: 'Long-Range', range: 3 },
    { type: 'Special Forces', range: 2 },
    { type: 'Siege', range: 4 },
    { type: 'custom_rifle', range: 2 },
  ]) {
    const mods = getHighGroundOffenseMods({ attacker: unit, attackerTile: hgIntact, rules });
    assert.equal(mods.bonusRange, 1);
    assert.equal(mods.bonusHitPct, 5);
    assert.equal(mods.visionBonus, 1);
    assert.equal(mods.clearOverlooksAdjacentCover, true);
  }
});

test('Offense: melee units get no range/hit bonus but keep +1 vision & overlook', () => {
  const mods = getHighGroundOffenseMods({ attacker: { type: 'Soldier', range: 1 }, attackerTile: hgIntact, rules });
  assert.equal(mods.bonusRange, 0);
  assert.equal(mods.bonusHitPct, 0);
  assert.equal(mods.visionBonus, 1);
  assert.equal(mods.clearOverlooksAdjacentCover, true);
  assert.equal(isRangedQualifier({ type: 'Soldier', baseRange: 1, range: 2 }, rules), false);
  assert.equal(isRangedQualifier({ type: 'Executive', baseRange: 2, range: 2 }, rules), true);
});

test('Targeting: only Long-Range, Special Forces, Siege, Signatures, or baseRange >= 2 can directly hit units on HG', () => {
  assert.equal(rules.targeting_high_ground_units.min_base_range_qualifies, 2);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Long-Range' }, defenderTile: hgIntact, rules }).allowed, true);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Special Forces' }, defenderTile: hgIntact, rules }).allowed, true);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Siege' }, defenderTile: hgIntact, rules }).allowed, true);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Goddess', isSignature: true }, defenderTile: hgIntact, rules }).allowed, true);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Signature' }, defenderTile: hgIntact, rules }).allowed, true);

  // TC-HG-TARGET-RANGED: ranged Goddess & ranged Executives qualify via baseRange >= 2
  const robin = canTargetUnitOnHighGround({ attacker: { type: 'Goddess', baseRange: 3, range: 3 }, defenderTile: hgIntact, rules });
  assert.equal(robin.allowed, true);
  assert.equal(robin.reason, 'eligible_high_ground_attacker');

  const rangedExec2 = canTargetUnitOnHighGround({ attacker: { type: 'Executive', baseRange: 2, range: 2 }, defenderTile: hgIntact, rules });
  assert.equal(rangedExec2.allowed, true);
  assert.equal(rangedExec2.reason, 'eligible_high_ground_attacker');

  const rangedExec3 = canTargetUnitOnHighGround({ attacker: { type: 'Executive', baseRange: 3, range: 3 }, defenderTile: hgIntact, rules });
  assert.equal(rangedExec3.allowed, true);
  assert.equal(rangedExec3.reason, 'eligible_high_ground_attacker');

  // Melee Goddess/Executive/Soldier remain blocked even when given a temporary range: 2 buff
  const meleeGod = canTargetUnitOnHighGround({ attacker: { type: 'Goddess', baseRange: 1, range: 1 }, defenderTile: hgIntact, rules });
  assert.equal(meleeGod.allowed, false);
  assert.equal(meleeGod.reason, 'melee_must_demolish_structure');

  const buffedMeleeGod = canTargetUnitOnHighGround({ attacker: { type: 'Goddess', baseRange: 1, range: 2 }, defenderTile: hgIntact, rules });
  assert.equal(buffedMeleeGod.allowed, false);
  assert.equal(buffedMeleeGod.reason, 'melee_must_demolish_structure');

  const meleeExec = canTargetUnitOnHighGround({ attacker: { type: 'Executive', baseRange: 1, range: 1 }, defenderTile: hgIntact, rules });
  assert.equal(meleeExec.allowed, false);
  assert.equal(meleeExec.reason, 'melee_must_demolish_structure');

  const buffedMeleeExec = canTargetUnitOnHighGround({ attacker: { type: 'Executive', baseRange: 1, range: 2 }, defenderTile: hgIntact, rules });
  assert.equal(buffedMeleeExec.allowed, false);
  assert.equal(buffedMeleeExec.reason, 'melee_must_demolish_structure');

  const buffedSoldier = canTargetUnitOnHighGround({ attacker: { type: 'Soldier', baseRange: 1, range: 2 }, defenderTile: hgIntact, rules });
  assert.equal(buffedSoldier.allowed, false);
  assert.equal(buffedSoldier.reason, 'melee_must_demolish_structure');

  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Soldier' }, defenderTile: hgIntact, rules }).allowed, false);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Tank' }, defenderTile: hgIntact, rules }).allowed, false);
});

test('Demolition Hit 1: intact -> cracked (1 HP left), zero fall penalty', () => {
  const r1 = applyStructureHit({
    tile: hgIntact,
    unitsOnTile: [{ id: 'u1', maxHp: 100, hp: 100 }],
    rules,
  });
  assert.equal(r1.didHit, true);
  assert.equal(r1.collapsed, false);
  assert.equal(r1.previousState, 'intact');
  assert.equal(r1.nextState, 'cracked');
  assert.equal(r1.tile.structureHp, 1);
  assert.equal(r1.tile.spriteKey, 'hg_office_cracked');
  assert.equal(r1.tile.isHighGround, true);
  assert.equal(r1.fallPenalties.length, 0);

  // Hit 2: cracked -> collapsed rubble + 35% max HP fall damage + 1 turn stun/no-counter
  const r2 = applyStructureHit({
    tile: r1.tile,
    unitsOnTile: [{ id: 'u1', maxHp: 100, hp: 80 }],
    rules,
  });
  assert.equal(r2.collapsed, true);
  assert.equal(r2.previousState, 'cracked');
  assert.equal(r2.nextState, 'collapsed');
  assert.equal(r2.tile.structureHp, 0);
  assert.equal(r2.tile.type, 'rubble');
  assert.equal(r2.tile.spriteKey, 'hg_office_collapsed');
  assert.equal(r2.tile.isHighGround, false);
  assert.equal(r2.tile.passableLowCover, true);

  const pen = r2.fallPenalties[0];
  assert.equal(pen.damage, 35);
  assert.equal(pen.nextHp, 45);
  assert.equal(pen.stunnedTurns, 1);
  assert.equal(pen.cannotCounterTurns, 1);
  assert.equal(pen.ko, false);
});

test('Collapse Fall Penalty: flat 35% max HP clamps cleanly to 0 KO without special 1/3 instant-kill rule', () => {
  const pen = computeCollapseFallPenalty({ id: 'u2', maxHp: 100, hp: 30 }, rules);
  assert.equal(pen.damage, 35);
  assert.equal(pen.nextHp, 0);
  assert.equal(pen.ko, true);
  assert.equal(pen.stunnedTurns, 0);

  const penAbove = computeCollapseFallPenalty({ id: 'u3', maxHp: 120, hp: 50 }, rules);
  assert.equal(penAbove.damage, 42);
  assert.equal(penAbove.nextHp, 8);
  assert.equal(penAbove.ko, false);
  assert.equal(penAbove.stunnedTurns, 1);
  assert.equal(penAbove.cannotCounterTurns, 1);
});

test('Collapsed tile reverts to passable rubble (no climb cost, no melee targeting block)', () => {
  const collapsedTile = createHighGroundTile({ id: 't_c', theme: 'hg_retail', structureHp: 0, rules });
  assert.equal(collapsedTile.type, 'rubble');
  assert.equal(getHighGroundMoveCost({ fromTile: plain, toTile: collapsedTile, baseTileCost: 1, rules }), 1);
  assert.equal(canTargetUnitOnHighGround({ attacker: { type: 'Soldier' }, defenderTile: collapsedTile, rules }).allowed, true);
  assert.equal(applyStructureHit({ tile: collapsedTile, rules }).didHit, false);
});


test('UI Badge: shown ONLY for living units on active intact or cracked high ground', () => {
  const aliveUnit = { id: 'u_alive', hp: 50, maxHp: 100 };
  const koUnit = { id: 'u_ko', hp: 0, maxHp: 100 };
  const hgCracked = createHighGroundTile({ id: 't_hg_cracked', theme: 'hg_office', structureHp: 1, rules });
  const hgCollapsed = createHighGroundTile({ id: 't_hg_collapsed', theme: 'hg_office', structureHp: 0, rules });

  assert.equal(shouldShowHighGroundBadge(aliveUnit, hgIntact), true);
  assert.equal(shouldShowHighGroundBadge(aliveUnit, hgCracked), true);
  assert.equal(shouldShowHighGroundBadge(aliveUnit, hgCollapsed), false);
  assert.equal(shouldShowHighGroundBadge(aliveUnit, plain), false);
  assert.equal(shouldShowHighGroundBadge(koUnit, hgIntact), false);
  assert.equal(shouldShowHighGroundBadge(null, hgIntact), false);
});

console.log(`\nALL ${passed}/${passed} High-Ground v2.0 tests PASSED.`);
