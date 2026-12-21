import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NEW_YEARS_2027_EVENT,
  getTierForShares,
  applySharesDelta,
  evaluateSeasonalEventMultiplier,
  calculateSkirmishShares,
  calculateOnlineMatchShares,
} from '../functions/rankConfig.js';

const EVENTS_CONFIG = { events: [DEFAULT_NEW_YEARS_2027_EVENT] };
const INSIDE_WINDOW_MS = Date.parse('2026-12-31T20:00:00Z'); // Dec 31 12:00 PM PT
const BEFORE_WINDOW_MS = Date.parse('2026-12-30T23:59:59-08:00');
const AFTER_WINDOW_MS = Date.parse('2027-01-02T00:00:00-08:00');

test('tier transitions follow configured thresholds cleanly', () => {
  assert.equal(getTierForShares(0).id, 'retail_intern');
  assert.equal(getTierForShares(249).id, 'retail_intern');
  assert.equal(getTierForShares(250).id, 'desk_analyst');
  assert.equal(getTierForShares(600).id, 'associate_trader');
  assert.equal(getTierForShares(1100).id, 'vice_president');
  assert.equal(getTierForShares(1800).id, 'managing_director');
  assert.equal(getTierForShares(2800).id, 'wall_street_titan');
  assert.equal(getTierForShares(-50).id, 'retail_intern');
});

test('applySharesDelta floors Shares at zero', () => {
  const res = applySharesDelta(10, -40);
  assert.equal(res.shares, 0);
  assert.equal(res.delta, -10);
  assert.equal(res.tier, 'retail_intern');
});

test('2x Shares event applies ONLY inside server UTC window, on qualifying map, on wins', () => {
  // Qualifying win inside window on New Year's map
  const win = evaluateSeasonalEventMultiplier({
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
    mapId: 'new_years_2027',
    isWin: true,
    track: 'paper_trading',
  });
  assert.equal(win.multiplier, 2.0);
  assert.equal(win.appliedEvent.id, 'new_years_2027');

  // Loss inside window on qualifying map -> NO 2x (winsOnly: true)
  const loss = evaluateSeasonalEventMultiplier({
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
    mapId: 'new_years_2027',
    isWin: false,
    track: 'paper_trading',
  });
  assert.equal(loss.multiplier, 1.0);
  assert.equal(loss.appliedEvent, null);

  // Wrong map inside window -> NO 2x
  const wrongMap = evaluateSeasonalEventMultiplier({
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
    mapId: 'small_garage_startup',
    isWin: true,
    track: 'trading_rank',
  });
  assert.equal(wrongMap.multiplier, 1.0);
  assert.equal(wrongMap.appliedEvent, null);

  // Outside window (before start) -> NO 2x
  const before = evaluateSeasonalEventMultiplier({
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: BEFORE_WINDOW_MS,
    mapId: 'new_years_2027',
    isWin: true,
    track: 'trading_rank',
  });
  assert.equal(before.multiplier, 1.0);

  // Outside window (after end) -> NO 2x
  const after = evaluateSeasonalEventMultiplier({
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: AFTER_WINDOW_MS,
    mapId: 'new_years_2027',
    isWin: true,
    track: 'trading_rank',
  });
  assert.equal(after.multiplier, 1.0);
});

test('zero client-clock trust: spoofed clientTimestamp is ignored', () => {
  const res = calculateSkirmishShares({
    mode: 'ranked',
    aiDifficulty: 'hard',
    mapId: 'new_years_2027',
    isWin: true,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: BEFORE_WINDOW_MS,
    clientTimestamp: '2026-12-31T18:00:00-08:00', // spoofed inside window
  });
  assert.equal(res.multiplier, 1.0);
  assert.equal(res.finalDelta, res.baseDelta);
  assert.equal(res.appliedEvent, null);
});

test('casual skirmishes always earn 0 rank Shares', () => {
  const res = calculateSkirmishShares({
    mode: 'casual',
    aiDifficulty: 'titan',
    mapId: 'new_years_2027',
    isWin: true,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
  });
  assert.equal(res.finalDelta, 0);
  assert.equal(res.appliedEvent, null);
});

test('online match 2x Shares applies on qualifying win and not on loss', () => {
  const win = calculateOnlineMatchShares({
    playlist: 'large_cap',
    mapId: 'ny_times_square_2027',
    isWin: true,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
  });
  assert.equal(win.baseDelta, 90);
  assert.equal(win.finalDelta, 180);
  assert.equal(win.multiplier, 2.0);

  const loss = calculateOnlineMatchShares({
    playlist: 'large_cap',
    mapId: 'ny_times_square_2027',
    isWin: false,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
  });
  assert.equal(loss.baseDelta, -40);
  assert.equal(loss.finalDelta, -40);
  assert.equal(loss.multiplier, 1.0);
});

test('medium_new_years_2027 receives 2x Shares inside server UTC window and 1x outside', () => {
  const inside = calculateSkirmishShares({
    mode: 'ranked',
    aiDifficulty: 'medium',
    mapId: 'medium_new_years_2027',
    isWin: true,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: INSIDE_WINDOW_MS,
  });
  assert.equal(inside.multiplier, 2.0);
  assert.equal(inside.finalDelta, inside.baseDelta * 2);
  assert.equal(inside.appliedEvent.id, 'new_years_2027');

  const outside = calculateSkirmishShares({
    mode: 'ranked',
    aiDifficulty: 'medium',
    mapId: 'medium_new_years_2027',
    isWin: true,
    eventsConfig: EVENTS_CONFIG,
    serverNowMs: AFTER_WINDOW_MS,
  });
  assert.equal(outside.multiplier, 1.0);
  assert.equal(outside.finalDelta, outside.baseDelta);
  assert.equal(outside.appliedEvent, null);
});
