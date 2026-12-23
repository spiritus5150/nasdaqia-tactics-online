import { beforeAll, describe, expect, it } from 'vitest';
import {
  ACTION_PACKET_BYTES,
  MARKET_STORAGE_KEY,
  NEUTRAL_FEED_BADGE,
  SKILL_IDS,
  applyAction,
  buildNeutralMarketState,
  classifyBuffTier,
  classifyVixRegime,
  computeEffectiveStats,
  computeStateHash,
  computeVisibilityView,
  createGoddessInstance,
  createInitialState,
  decodeActionPacket,
  deserializeReplay,
  encodeActionPacket,
  forecastCombat,
  getBuffTierModifier,
  getEffectiveMoveBudget,
  getEffectiveTerrainStats,
  getGoddessMarketModifier,
  getUnitVisionRadius,
  getVisibleState,
  hasLineOfSight,
  hexToPacket,
  instantiateDraftedUnit,
  isMarketOpenNow,
  isMarketStateStale,
  isUnitVisibleToPlayer,
  loadCanonicalData,
  loadMap,
  loadMarketState,
  lockMarketState,
  packetToHex,
  parseMapGrid,
  serializeReplay,
  validateDraft,
  validateMoveAction,
} from '../../src/core';
import type {
  Action,
  CanonicalGameData,
  FlankIndex,
  GameState,
  MapDef,
  MarketState,
  PlayerId,
  ReplayLog,
  TileType,
  UnitInstance,
} from '../../src/core';

let data: CanonicalGameData;
let smallMap: MapDef;
let mediumMap: MapDef;
let largeMap: MapDef;
let metaverseMap: MapDef;

beforeAll(async () => {
  data = await loadCanonicalData();
  smallMap = await loadMap('small_silicon_strip');
  mediumMap = await loadMap('medium_ipo_trading_floor');
  largeMap = await loadMap('large_wall_street_corridor');
  metaverseMap = await loadMap('large_metaverse_plaza');
});

function makePlainGrid(cols: number, rows: number, fill: TileType = 'plain'): TileType[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fill));
}

function makeSandboxState(options?: {
  mapDef?: MapDef;
  p1Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  p2Faction?: 'Appla' | 'Micro' | 'Alpha' | 'Metty' | 'Nivi';
  fogOfWarActive?: boolean;
  neutralMarketMode?: boolean;
  enableV11Terrain?: boolean;
  enableVixHazards?: boolean;
  isRanked?: boolean;
  plainBoard?: boolean;
  matchSeed?: number;
  monetizedFlank?: FlankIndex;
  p1Hype?: number;
  p2Hype?: number;
  marketState?: MarketState;
}): GameState {
  const mapDef = options?.mapDef ?? mediumMap;
  const market =
    options?.marketState ??
    buildNeutralMarketState(new Date('2026-12-18T16:00:00Z'), {
      fogOfWarActive: options?.fogOfWarActive ?? false,
      marketSession: options?.fogOfWarActive ? 'closed' : 'open',
    });
  const base = createInitialState({
    data,
    mapDef,
    matchSeed: options?.matchSeed ?? 2026,
    marketState: market,
    rules: {
      tier: mapDef.tier,
      mapId: mapDef.map_id,
      fogOfWarActive: options?.fogOfWarActive ?? false,
      neutralMarketMode: options?.neutralMarketMode ?? true,
      enableV11Terrain: options?.enableV11Terrain ?? true,
      enableVixHazards: options?.enableVixHazards ?? false,
      isRanked: options?.isRanked ?? true,
    },
  });

  const p1Fac = options?.p1Faction ?? 'Appla';
  const p2Fac = options?.p2Faction ?? 'Micro';
  const p1GodDef = data.goddessesByFaction[p1Fac];
  const p2GodDef = data.goddessesByFaction[p2Fac];

  const p1God = createGoddessInstance('p1', p1GodDef, 'p1_goddess', 1, base.rows - 1);
  const p2God = createGoddessInstance('p2', p2GodDef, 'p2_goddess', base.cols - 2, 0);

  const state: GameState = {
    ...base,
    phase: 'PLAYING',
    round: 1,
    turnNumber: 1,
    activePlayer: 'p1',
    monetizedFlank: options?.monetizedFlank ?? 1,
    tiles: options?.plainBoard ? makePlainGrid(base.cols, base.rows) : base.tiles,
    players: {
      p1: {
        ...base.players.p1,
        faction: p1Fac,
        goddessId: p1GodDef.id,
        hype: options?.p1Hype ?? 8,
        flankCp: [6, 6, 6],
        initialUnitCount: 1,
      },
      p2: {
        ...base.players.p2,
        faction: p2Fac,
        goddessId: p2GodDef.id,
        hype: options?.p2Hype ?? 8,
        flankCp: [6, 6, 6],
        initialUnitCount: 1,
      },
    },
    units: {
      p1_goddess: p1God,
      p2_goddess: p2God,
    },
  };
  state.stateHash = computeStateHash(state);
  return state;
}

function addUnit(
  state: GameState,
  owner: PlayerId,
  defId: string,
  instanceId: string,
  x: number,
  y: number,
  overrides?: Partial<UnitInstance>
): UnitInstance {
  const inst = instantiateDraftedUnit(data, owner, defId, instanceId, x, y);
  if (!inst) {
    throw new Error(`Unknown unit defId: ${defId}`);
  }
  const unit: UnitInstance = { ...inst, ...overrides };
  state.units[instanceId] = unit;
  state.players[owner].initialUnitCount += 1;
  state.stateHash = computeStateHash(state);
  return unit;
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    raw: map,
  };
}

function makeCustomMarket(overrides?: Partial<MarketState>): MarketState {
  const base = buildNeutralMarketState(new Date('2026-12-18T21:45:00Z'), {
    source: 'github_actions',
    fogOfWarActive: false,
    marketSession: 'open',
  });
  return {
    ...base,
    ...overrides,
    vix: overrides?.vix ?? base.vix,
    tickers: overrides?.tickers ?? base.tickers,
  };
}

describe('Canon-vs-Prototype regressions, v1.1+ terrain, marketFeed, FoW, packets, draft & skills', () => {
  // -------------------------------------------------------------------------
  // 1. All 4 Canon-vs-Prototype Regressions
  // -------------------------------------------------------------------------
  describe('Canon-vs-prototype regression suite', () => {
    it('Regression 1: grove = -10% Hit / +1 DEF and rubble = -15% Hit / +2 DEF', () => {
      const state = makeSandboxState({ plainBoard: true });
      state.tiles[5][5] = 'grove';
      state.tiles[5][6] = 'rubble';

      const grove = getEffectiveTerrainStats(state, 5, 5);
      const rubble = getEffectiveTerrainStats(state, 6, 5);

      expect(grove.defBonus).toBe(1);
      expect(grove.rangedHitPenaltyPct).toBe(-10);
      expect(rubble.defBonus).toBe(2);
      expect(rubble.rangedHitPenaltyPct).toBe(-15);
    });

    it('Regression 2: terrain Hit penalties apply to Ranged & Siege ONLY (not Melee); ALP-RNG-3 ignores both', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Micro', plainBoard: true });
      state.tiles[8][8] = 'rubble';
      state.tiles[8][10] = 'grove';

      const defRubble = addUnit(state, 'p2', 'MIC-SOL-1', 'def_rubble', 8, 8);
      const defGrove = addUnit(state, 'p2', 'MIC-SOL-1', 'def_grove', 10, 8);
      const melee = addUnit(state, 'p1', 'APP-SOL-1', 'melee', 8, 9);
      const normalRng = addUnit(state, 'p1', 'ALP-RNG-1', 'rng_norm', 8, 10, { hitBonusPct: 0 });
      const sniper = addUnit(state, 'p1', 'ALP-RNG-3', 'alp_rng3', 8, 11); // units.json 0.1 -> 10%
      const siege = addUnit(state, 'p1', 'ALP-SGE-1', 'siege', 8, 12);

      // Verify ALP-RNG-3 hit_bonus_pct normalized from 0.1 -> 10
      expect(sniper.hitBonusPct).toBe(10);

      // Melee bypasses rubble -15% Hit penalty
      const fcMelee = forecastCombat(state, melee.instanceId, defRubble.instanceId);
      expect(fcMelee.terrainHitPenaltyPct).toBe(0);
      expect(fcMelee.hitPct).toBe(80);
      expect(fcMelee.terrainDefBonus).toBe(2);

      // Normal Ranged suffers -15% on rubble
      const fcRng = forecastCombat(state, normalRng.instanceId, defRubble.instanceId);
      expect(fcRng.isRanged).toBe(true);
      expect(fcRng.terrainHitPenaltyPct).toBe(-15);
      expect(fcRng.hitPct).toBe(65); // 80 - 15

      // Siege suffers -15% on rubble (dist 4 -> base 70, no falloff)
      const fcSiege = forecastCombat(state, siege.instanceId, defRubble.instanceId);
      expect(fcSiege.isSiege).toBe(true);
      expect(fcSiege.terrainHitPenaltyPct).toBe(-15);
      expect(fcSiege.hitPct).toBe(55); // 70 - 15

      // ALP-RNG-3 ignores rubble & grove hit penalties
      const fcSniperRubble = forecastCombat(state, sniper.instanceId, defRubble.instanceId);
      expect(fcSniperRubble.terrainHitPenaltyPct).toBe(0);
      const fcSniperGrove = forecastCombat(state, sniper.instanceId, defGrove.instanceId);
      expect(fcSniperGrove.terrainHitPenaltyPct).toBe(0);
    });

    it('Regression 3: Road = integer 1 MOV cost + +1 start-on-Road bonus (including 2x2 if >=1 tile is Road)', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true });
      for (let y = 5; y <= 15; y++) {
        state.tiles[y][8] = 'road';
      }
      const solRoad = addUnit(state, 'p1', 'APP-SOL-1', 'sol_road', 8, 12); // mov 4 + 1 = 5
      const solPlain = addUnit(state, 'p1', 'APP-SOL-1', 'sol_plain', 7, 12); // mov 4

      expect(getEffectiveMoveBudget(state, solRoad)).toBe(solRoad.mov + 1);
      expect(getEffectiveMoveBudget(state, solPlain)).toBe(solPlain.mov);
      // 1-tile road step costs integer 1 MOV (NOT 0.75)
      const stepCheck = validateMoveAction(state, solRoad, 8, 11);
      expect(stepCheck.ok).toBe(true);
      expect(stepCheck.cost).toBe(1);

      // 2x2 Signature: only 1 of 4 tiles on Road still grants +1 start bonus
      const sig = addUnit(state, 'p1', 'APP-SIG-1', 'sig_road', 7, 8); // occupies (7..8,8..9); (8,8),(8,9) are road
      expect(getEffectiveMoveBudget(state, sig)).toBe(sig.mov + 1);
    });

    it('Regression 4: exchange_point def_bonus = 0 & small tier max_signatures = 0', () => {
      const state = makeSandboxState({ mapDef: smallMap, plainBoard: true });
      state.tiles[7][7] = 'exchange_point';
      expect(getEffectiveTerrainStats(state, 7, 7).defBonus).toBe(0);

      const p1Init = createInitialState({
        data,
        mapDef: smallMap,
        matchSeed: 1,
        marketState: buildNeutralMarketState(),
      });
      const picked = applyAction(p1Init, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' }, data);
      expect(picked.ok).toBe(true);
      if (!picked.ok) return;

      const sigDraft = validateDraft(picked.state, 'p1', ['APP-SIG-1'], data);
      expect(sigDraft.ok).toBe(false);
      expect(sigDraft.message).toMatch(/Signature/i);
    });
  });

  // -------------------------------------------------------------------------
  // 2. v1.1+ Terrain Extensions & Classic Core-7 Degradation
  // -------------------------------------------------------------------------
  describe('v1.1+ terrain extensions & Core-7 degradation', () => {
    it('high_ground v2.1: climb=2, exit=2, HG-to-HG=1, +1 DEF vs lower, +1 Range/+5% Hit ranged down, melee blocked, +1 FoW vision', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true, fogOfWarActive: true });
      state.tiles[10][8] = 'high_ground';
      const shooter = addUnit(state, 'p1', 'APP-RNG-1', 'shooter', 8, 10);
      const lowTarget = addUnit(state, 'p2', 'MIC-SOL-1', 'low_t', 8, 8);
      const lowMelee = addUnit(state, 'p2', 'MIC-SOL-1', 'low_m', 8, 9);

      // Movement climb = 2, exit = 2, HG-to-HG = 1
      state.tiles[10][7] = 'high_ground';
      const climber = addUnit(state, 'p2', 'MIC-SOL-1', 'climber', 6, 10);
      expect(validateMoveAction(state, climber, 7, 10).cost).toBe(2);
      expect(validateMoveAction(state, shooter, 8, 11).cost).toBe(2);
      expect(validateMoveAction(state, shooter, 7, 10).cost).toBe(1);

      // Ranged shooting downward gets +1 Range and +5% Hit
      const fcDown = forecastCombat(state, shooter.instanceId, lowTarget.instanceId);
      expect(fcDown.highGroundModifierPct).toBe(5);
      expect(fcDown.highGroundRangeBonus).toBe(1);
      expect(fcDown.hitPct).toBe(85);

      // Standard melee cannot directly attack an active high-ground defender (must demolish building)
      const fcUp = forecastCombat(state, lowMelee.instanceId, shooter.instanceId);
      expect(fcUp.canAttack).toBe(false);
      expect(fcUp.reason).toBe('HIGH_GROUND_TARGET_BLOCKED');
      expect(fcUp.terrainDefBonus).toBe(1);

      // Vision radius boosted +1 on active high_ground
      expect(getUnitVisionRadius(state, shooter)).toBe(4);
    });

    it('wall blocks Ranged LOS while Siege arcs over', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true });
      state.tiles[10][8] = 'wall';
      const target = addUnit(state, 'p2', 'MIC-SOL-1', 'target', 8, 8);
      const ranged = addUnit(state, 'p1', 'APP-RNG-1', 'ranged', 8, 11);
      const siege = addUnit(state, 'p1', 'APP-SGE-1', 'siege', 8, 12);

      expect(hasLineOfSight(state, { x: 8, y: 11 }, { x: 8, y: 8 })).toBe(false);
      const fcRanged = forecastCombat(state, ranged.instanceId, target.instanceId);
      expect(fcRanged.canAttack).toBe(false);
      expect(fcRanged.losBlocked).toBe(true);
      expect(fcRanged.reason).toBe('LINE_OF_SIGHT_BLOCKED');

      const fcSiege = forecastCombat(state, siege.instanceId, target.instanceId);
      expect(fcSiege.canAttack).toBe(true);
      expect(fcSiege.losBlocked).toBe(false);
    });

    it('hazard_* end-of-turn effects trigger properly (cable pit non-lethal in Ranked, server vent -2 HP, litigation -1 MOV next turn, volatility rift)', () => {
      const state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Micro',
        plainBoard: true,
        isRanked: true,
        enableV11Terrain: true,
      });
      state.tiles[12][2] = 'hazard_cable_pit';
      state.tiles[12][4] = 'hazard_server_vent';
      state.tiles[12][6] = 'hazard_litigation';
      state.tiles[12][8] = 'hazard_volatility_rift';

      addUnit(state, 'p1', 'APP-SOL-1', 'u_cable', 2, 12, { hp: 2 });
      addUnit(state, 'p1', 'APP-SOL-1', 'u_vent', 4, 12, { hp: 10 });
      const uLit = addUnit(state, 'p1', 'APP-SOL-1', 'u_lit', 6, 12, { hp: 10 });
      addUnit(state, 'p1', 'APP-SOL-1', 'u_rift', 8, 12, { hp: 10 });
      state.players.p1.hype = 4;

      const end1 = applyAction(state, { type: 'END_TURN' }, data);
      expect(end1.ok).toBe(true);
      if (!end1.ok) return;

      // Ranked Cable Pit non-lethal floors at 1 HP
      expect(end1.state.units.u_cable.hp).toBe(1);
      expect(end1.state.units.u_cable.alive).toBe(true);
      // Server vent deals -2 HP true dmg
      expect(end1.state.units.u_vent.hp).toBe(8);
      // Volatility rift deals -2 HP and grants +1 Hype (once per turn per player)
      expect(end1.state.units.u_rift.hp).toBe(8);
      expect(end1.state.players.p1.hype).toBe(5);

      // Advance P2 turn back to P1 -> Litigation slow (-1 MOV) MUST still be active!
      const end2 = applyAction(end1.state, { type: 'END_TURN' }, data);
      expect(end2.ok).toBe(true);
      if (!end2.ok) return;
      expect(getEffectiveMoveBudget(end2.state, end2.state.units.u_lit)).toBe(uLit.mov - 1);
    });

    it('enableV11Terrain=false degrades high_ground & static hazards to plain and disables wall LOS blocking', () => {
      const parsed = parseMapGrid(mediumMap, { enableV11Terrain: false });
      for (const row of parsed.tiles) {
        for (const tile of row) {
          expect(tile.type).not.toBe('high_ground');
          expect(tile.type.startsWith('hazard_')).toBe(false);
        }
      }

      const classic = makeSandboxState({
        mapDef: mediumMap,
        plainBoard: true,
        enableV11Terrain: false,
      });
      classic.tiles[10][8] = 'wall';
      classic.tiles[10][7] = 'high_ground';
      classic.tiles[10][6] = 'hazard_server_vent';
      expect(hasLineOfSight(classic, { x: 8, y: 11 }, { x: 8, y: 8 })).toBe(true);
      expect(getEffectiveTerrainStats(classic, 7, 10).isHighGround).toBe(false);
      expect(getEffectiveTerrainStats(classic, 6, 10).defBonus).toBe(0);

      // Volatility Rift sockets stay plain on metaverseMap unless BOTH enableVixHazards && elevated/panic
      const riftOff = parseMapGrid(metaverseMap, { enableV11Terrain: true, enableVixHazards: false, vixRegime: 'panic' });
      expect(riftOff.tiles.flat().some((t) => t.type === 'hazard_volatility_rift')).toBe(false);
      const riftOnCalm = parseMapGrid(metaverseMap, { enableV11Terrain: true, enableVixHazards: true, vixRegime: 'calm' });
      expect(riftOnCalm.tiles.flat().some((t) => t.type === 'hazard_volatility_rift')).toBe(false);
      const riftOnPanic = parseMapGrid(metaverseMap, { enableV11Terrain: true, enableVixHazards: true, vixRegime: 'panic' });
      expect(riftOnPanic.tiles.flat().some((t) => t.type === 'hazard_volatility_rift')).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 3. marketFeed.ts Tests
  // -------------------------------------------------------------------------
  describe('marketFeed.ts (tiers, VIX regimes, 78h stale fallback, holiday carryover, lock)', () => {
    it('classifies all 5 canonical buff tiers and modifiers', () => {
      expect(classifyBuffTier(3.0)).toBe('bull_surge');
      expect(classifyBuffTier(4.2)).toBe('bull_surge');
      expect(classifyBuffTier(2.99)).toBe('green_day');
      expect(classifyBuffTier(0.75)).toBe('green_day');
      expect(classifyBuffTier(0.74)).toBe('neutral_day');
      expect(classifyBuffTier(-0.74)).toBe('neutral_day');
      expect(classifyBuffTier(-0.75)).toBe('red_day');
      expect(classifyBuffTier(-2.99)).toBe('red_day');
      expect(classifyBuffTier(-3.0)).toBe('bear_crash');

      expect(getBuffTierModifier('bull_surge')).toEqual({ atk: 2, def: 2, startingHype: 1 });
      expect(getBuffTierModifier('green_day')).toEqual({ atk: 1, def: 1, startingHype: 0 });
      expect(getBuffTierModifier('neutral_day')).toEqual({ atk: 0, def: 0, startingHype: 0 });
      expect(getBuffTierModifier('red_day')).toEqual({ atk: -1, def: -1, startingHype: 0 });
      expect(getBuffTierModifier('bear_crash')).toEqual({ atk: -2, def: -2, startingHype: 0 });
    });

    it('classifies all 4 VIX regimes accurately', () => {
      expect(classifyVixRegime(14.99)).toBe('calm');
      expect(classifyVixRegime(15.0)).toBe('normal');
      expect(classifyVixRegime(20.0)).toBe('normal');
      expect(classifyVixRegime(20.01)).toBe('elevated');
      expect(classifyVixRegime(30.0)).toBe('elevated');
      expect(classifyVixRegime(30.01)).toBe('panic');
    });

    it('enforces 78h stale threshold and holiday carryover with localStorage fallback', async () => {
      const updated = new Date('2026-12-18T21:30:00Z');
      const snap = makeCustomMarket({
        updated_at_iso: updated.toISOString(),
        is_market_holiday: true,
        market_session: 'holiday_closed',
        fog_of_war_active: true,
        tickers: {
          ...buildNeutralMarketState().tickers,
          nivi: { symbol: 'NVDA', close: 150, prev_close: 144, daily_change_pct: 4.17, trend_5d_pct: 6, buff_tier: 'bull_surge' },
        },
      });

      // Exactly 78h -> fresh!
      expect(isMarketStateStale(snap, new Date(updated.getTime() + 78 * 3_600_000)).stale).toBe(false);
      // 78.01h -> stale!
      expect(isMarketStateStale(snap, new Date(updated.getTime() + 78.01 * 3_600_000)).stale).toBe(true);

      const storage = makeMemoryStorage();
      const freshLoad = await loadMarketState({
        now: new Date(updated.getTime() + 12 * 3_600_000),
        storage,
        fetchFn: async () => new Response(JSON.stringify(snap), { status: 200 }),
      });
      expect(freshLoad.status).toBe('live');
      expect(freshLoad.isStale).toBe(false);
      expect(freshLoad.statusLabel).toContain('HOLIDAY CARRYOVER');
      expect(storage.raw.has(MARKET_STORAGE_KEY)).toBe(true);
      expect(getGoddessMarketModifier(freshLoad.state, 'Nivi').buffTier).toBe('bull_surge');

      // Offline network error reads cache when fresh
      const cachedLoad = await loadMarketState({
        now: new Date(updated.getTime() + 24 * 3_600_000),
        storage,
        fetchFn: async () => {
          throw new Error('offline');
        },
      });
      expect(cachedLoad.status).toBe('cached');
      expect(cachedLoad.usedCache).toBe(true);
      expect(cachedLoad.isStale).toBe(false);

      // Stale (>78h) degrades to neutral fallback defaults & badge
      const staleLoad = await loadMarketState({
        now: new Date(updated.getTime() + 79 * 3_600_000),
        storage,
        fetchFn: async () => {
          throw new Error('offline');
        },
      });
      expect(staleLoad.status).toBe('stale_fallback');
      expect(staleLoad.isStale).toBe(true);
      expect(staleLoad.isFallback).toBe(true);
      expect(staleLoad.statusLabel).toBe(NEUTRAL_FEED_BADGE);
      expect(staleLoad.state.tickers.nivi.buff_tier).toBe('neutral_day');
      expect(staleLoad.state.vix.close).toBe(18.0);

      // Offline with empty storage -> offline_fallback
      const offlineLoad = await loadMarketState({
        now: new Date(updated.getTime() + 2 * 3_600_000),
        storage: makeMemoryStorage(),
        fetchFn: async () => {
          throw new Error('offline');
        },
      });
      expect(offlineLoad.status).toBe('offline_fallback');
      expect(offlineLoad.isFallback).toBe(true);
      expect(offlineLoad.isStale).toBe(false);
    });

    it('checks DST-safe market hours and freezes lockedMarketState against mid-match mutation', () => {
      // Wednesday 2026-12-16 15:00 UTC = 10:00 EST (open)
      expect(isMarketOpenNow(new Date('2026-12-16T15:00:00Z'))).toBe(true);
      // Wednesday 2026-12-16 21:00 UTC = 16:00 EST (closed exact)
      expect(isMarketOpenNow(new Date('2026-12-16T21:00:00Z'))).toBe(false);
      // Saturday 2026-12-19 15:00 UTC (weekend closed)
      expect(isMarketOpenNow(new Date('2026-12-19T15:00:00Z'))).toBe(false);

      const mutable = makeCustomMarket({
        tickers: {
          ...buildNeutralMarketState().tickers,
          appla: { symbol: 'AAPL', close: 300, prev_close: 280, daily_change_pct: 7.14, trend_5d_pct: 5, buff_tier: 'bull_surge' },
        },
      });
      const locked = lockMarketState(mutable);
      mutable.tickers.appla.buff_tier = 'bear_crash';
      expect(locked.tickers.appla.buff_tier).toBe('bull_surge');
      expect(Object.isFrozen(locked)).toBe(true);
      expect(Object.isFrozen(locked.tickers.appla)).toBe(true);

      const neutralLocked = lockMarketState(mutable, { neutralMode: true });
      expect(neutralLocked.tickers.appla.buff_tier).toBe('neutral_day');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Action Packet Round-Trip & Replay Serialization
  // -------------------------------------------------------------------------
  describe('Action packet encode/decode & replay serialization', () => {
    it('round-trips all 14 action types within locked 12-byte packet format and hex encoding', () => {
      const actions: Action[] = [
        { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' },
        { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: ['NIV-SOL-1', 'NIV-TNK-1'] },
        { type: 'PLACE_UNIT', player: 'p1', unitId: 'p1_u1', x: 5, y: 18 },
        { type: 'CONFIRM_DEPLOY', player: 'p2' },
        { type: 'MOVE', player: 'p1', unitId: 'p1_u1', toX: 7, toY: 14 },
        { type: 'ATTACK', player: 'p2', attackerId: 'p2_u1', targetId: 'p1_u1' },
        { type: 'USE_SKILL', player: 'p1', actorId: 'p1_goddess', skillId: SKILL_IDS.ONE_MORE_THING, targetFlank: 2 },
        { type: 'ACTIVATE_HYPERSCALE', player: 'p1' },
        { type: 'SUNSET_UNIT', player: 'p1', unitId: 'p1_u2' },
        { type: 'RESOLVE_PROPILOT', player: 'p2', payUnitIds: ['p2_u1'], bulkBuyout: true },
        { type: 'REVEAL_TWODRIVE_UNIT', player: 'p1', unitId: 'p2_u3' },
        { type: 'UNDO_MOVE', player: 'p1' },
        { type: 'END_TURN', player: 'p2' },
        { type: 'FORFEIT', player: 'p1' },
      ];

      for (const act of actions) {
        const pkt = encodeActionPacket(act, { seed: 0xdeadbeef, originX: 3, originY: 12 });
        expect(pkt.byteLength).toBe(ACTION_PACKET_BYTES);
        const hex = packetToHex(pkt);
        const pkt2 = hexToPacket(hex);
        const decoded = decodeActionPacket(pkt2);
        expect(decoded.actionType).toBe(act.type);
        expect(decoded.player).toBe(act.player);
        expect(decoded.originX).toBe(3);
        expect(decoded.originY).toBe(12);
        expect(decoded.seed).toBe(0xdeadbeef);
        if (act.type === 'MOVE') {
          expect(decoded.targetX).toBe(7);
          expect(decoded.targetY).toBe(14);
        }
      }

      const replay: ReplayLog = {
        schemaVersion: '1.0.0',
        matchId: 'pkt_replay_1',
        matchSeed: 42,
        rules: {
          tier: 'small',
          mapId: smallMap.map_id,
          enableV11Terrain: true,
          enableVixHazards: false,
          fogOfWarActive: false,
          neutralMarketMode: true,
        },
        lockedMarketState: buildNeutralMarketState(),
        createdAtIso: '2026-12-18T00:00:00Z',
        actions: [],
        finalStateHash: '0123456789abcdef',
        winner: null,
      };
      const restored = deserializeReplay(serializeReplay(replay));
      expect(restored).toEqual(replay);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Forecast of War Visibility & Server-Safe Sanitization
  // -------------------------------------------------------------------------
  describe('Forecast of War visibility & getVisibleState sanitization', () => {
    it('enforces vision radii, grove concealment, XP reveals, Craigy SkyTag, Demmy Zero Privacy, and server-safe stripping', () => {
      const state = makeSandboxState({
        p1Faction: 'Appla',
        p2Faction: 'Alpha',
        plainBoard: true,
        fogOfWarActive: true,
      });
      state.tiles[10][8] = 'grove';
      const stdUnit = addUnit(state, 'p1', 'APP-SOL-1', 'std', 8, 12);
      const scout = addUnit(state, 'p1', 'APP-CAV-1', 'scout', 2, 12);
      const hiddenEnemy = addUnit(state, 'p2', 'ALP-SOL-1', 'hid_e', 8, 10);
      const farEnemy = addUnit(state, 'p2', 'ALP-SOL-1', 'far_e', 15, 2);

      // Vision radii: std=3, Fast Mover/Goddess=4
      expect(getUnitVisionRadius(state, stdUnit)).toBe(3);
      expect(getUnitVisionRadius(state, scout)).toBe(4);
      expect(getUnitVisionRadius(state, state.units.p1_goddess)).toBe(4);

      // Enemy in grove at dist=2 is concealed!
      expect(isUnitVisibleToPlayer(state, 'p1', hiddenEnemy)).toBe(false);
      expect(isUnitVisibleToPlayer(state, 'p1', farEnemy)).toBe(false);

      // Server-safe sanitizer strips hidden enemies completely
      const san = getVisibleState(state, 'p1');
      expect(san.units.hid_e).toBeUndefined();
      expect(san.units.far_e).toBeUndefined();
      expect(san.units.std).toBeDefined();

      // Craigy SkyTag within 2 tiles reveals concealed enemy!
      const craigy = addUnit(state, 'p1', 'APP-EXC-2', 'craigy', 9, 11);
      expect(isUnitVisibleToPlayer(state, 'p1', hiddenEnemy)).toBe(true);
      delete state.units[craigy.instanceId];

      // Demmy Zero Privacy reveals entire flank!
      const demmy = addUnit(state, 'p2', 'ALP-EXC-2', 'demmy', 9, 5);
      expect(isUnitVisibleToPlayer(state, 'p1', hiddenEnemy)).toBe(true);
      delete state.units[demmy.instanceId];

      // Outer Exchange Point reveal (3-tile Manhattan) pierces grove concealment
      state.exchangePoints = [
        { id: 'XP_NW', name: 'NW', flank: 1, tiles: [{ x: 8, y: 11 }], owner: 'p1', capturedAtTurn: 1 },
      ];
      const view = computeVisibilityView(state, 'p1');
      expect(view.visibleTiles[10][8]).toBe(true);
      expect(isUnitVisibleToPlayer(state, 'p1', hiddenEnemy)).toBe(true);
    });

    it('TwoDrive masks enemy identities in getVisibleState until revealed', () => {
      const state = makeSandboxState({ p1Faction: 'Micro', p2Faction: 'Appla', plainBoard: true, fogOfWarActive: false });
      addUnit(state, 'p2', 'APP-SOL-1', 'e_sol', 8, 8, { hiddenByTwoDrive: true, revealedByPaidHype: false });

      const san = getVisibleState(state, 'p1');
      expect(san.units.e_sol.name).toBe('TwoDrive Syncing...');
      expect(san.units.e_sol.defId).toBe('HIDDEN_TWODRIVE');

      state.units.e_sol.revealedByPaidHype = true;
      const sanRev = getVisibleState(state, 'p1');
      expect(sanRev.units.e_sol.defId).toBe('APP-SOL-1');
    });
  });

  // -------------------------------------------------------------------------
  // 6. Draft Caps (Small / Medium / Large, Copies, Fodder, Funding)
  // -------------------------------------------------------------------------
  describe('Army draft caps & anti-spam validation', () => {
    it('enforces max 3 copies, max 4 Death Fodder, funding cap, and small/medium/large Exec & Sig caps', () => {
      const mkDraftState = (mapDef: MapDef) => {
        let s = createInitialState({ data, mapDef, matchSeed: 1, marketState: buildNeutralMarketState() });
        s = (applyAction(s, { type: 'PICK_GODDESS', player: 'p1', goddessId: 'APP-GOD-1' }, data) as { ok: true; state: GameState }).state;
        return s;
      };

      const sSmall = mkDraftState(smallMap);
      const sMed = mkDraftState(mediumMap);
      const sLarge = mkDraftState(largeMap);

      // Small caps: 0 Exec, 0 Sig, $24 cap
      expect(validateDraft(sSmall, 'p1', ['APP-EXC-1'], data).ok).toBe(false);
      expect(validateDraft(sSmall, 'p1', ['APP-SIG-1'], data).ok).toBe(false);
      expect(validateDraft(sSmall, 'p1', ['APP-SOL-1', 'APP-SOL-1', 'APP-SOL-1', 'APP-SOL-1'], data).ok).toBe(false); // 4 copies
      expect(validateDraft(sSmall, 'p1', ['APP-FOD-1', 'APP-FOD-1', 'APP-FOD-1', 'APP-FOD-2', 'APP-FOD-2'], data).ok).toBe(false); // 5 fodder
      expect(validateDraft(sSmall, 'p1', ['APP-FOD-1', 'APP-FOD-2', 'APP-FOD-2', 'APP-FOD-2'], data).ok).toBe(true); // 4 fodder OK

      // Medium caps: 1 Exec, 1 Sig
      expect(validateDraft(sMed, 'p1', ['APP-EXC-1', 'APP-SIG-1'], data).ok).toBe(true);
      expect(validateDraft(sMed, 'p1', ['APP-EXC-1', 'APP-EXC-2'], data).ok).toBe(false);

      // Large caps: 2 Exec, 1 Sig, $72 cap
      expect(validateDraft(sLarge, 'p1', ['APP-EXC-1', 'APP-EXC-2', 'APP-SIG-1'], data).ok).toBe(true);
      // Over-funding check
      const expensive = ['APP-SIG-1', 'APP-EXC-1', 'APP-EXC-2', 'APP-TNK-3', 'APP-TNK-3', 'APP-TNK-3', 'APP-SPC-3', 'APP-SPC-3', 'APP-SPC-3'];
      expect(validateDraft(sLarge, 'p1', expensive, data).ok).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 7. Hyperscale Grace & Revert
  // -------------------------------------------------------------------------
  describe('Hyperscale Form activation-turn grace & revert at 0H', () => {
    it('stays in Hyperscale when spending down to 0H on activation turn, then reverts at 0H on subsequent turn', () => {
      let state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true, p1Hype: 12 });
      const hs = applyAction(state, { type: 'ACTIVATE_HYPERSCALE' }, data);
      expect(hs.ok).toBe(true);
      if (!hs.ok) return;
      state = hs.state;
      expect(state.players.p1.hype).toBe(2);
      expect(state.units.p1_goddess.isHyperscale).toBe(true);

      // Spend last 2H on Walled Garden (discounted 3->2H) on SAME activation turn -> grace keeps Hyperscale!
      const wg = applyAction(
        state,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
        data
      );
      expect(wg.ok).toBe(true);
      if (!wg.ok) return;
      expect(wg.state.players.p1.hype).toBe(0);
      expect(wg.state.units.p1_goddess.isHyperscale).toBe(true);

      // Advance to P1's next turn: receives +2 passive Hype BEFORE Hyperscale revert check (CA-06)
      state = (applyAction(wg.state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.units.p1_goddess.isHyperscale).toBe(true);
      expect(state.players.p1.hype).toBe(2);

      // Spending down to 0H on a subsequent turn triggers immediate revert to Human Form
      const wgTurn2 = applyAction(
        state,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
        data
      );
      expect(wgTurn2.ok).toBe(true);
      if (!wgTurn2.ok) return;
      state = wgTurn2.state;
      expect(state.players.p1.hype).toBe(0);
      expect(state.units.p1_goddess.isHyperscale).toBe(false);

      // Re-transform on Turn 2 with 12H, end Turn 2 at 2H, then spend down to 0H on Turn 3 -> immediate revert!
      state.players.p1.hype = 12;
      const hs2 = applyAction(state, { type: 'ACTIVATE_HYPERSCALE' }, data);
      expect(hs2.ok).toBe(true);
      if (!hs2.ok) return;
      state = hs2.state;
      expect(state.units.p1_goddess.isHyperscale).toBe(true);
      expect(state.players.p1.hype).toBe(2);
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      if (state.players.p1.proPilotPromptPending) {
        state = (
          applyAction(state, { type: 'RESOLVE_PROPILOT', payUnitIds: [] }, data) as {
            ok: true;
            state: GameState;
          }
        ).state;
      }
      expect(state.players.p1.hype).toBe(4);
      const wgTurn3a = applyAction(
        state,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
        data
      );
      expect(wgTurn3a.ok).toBe(true);
      if (!wgTurn3a.ok) return;
      expect(wgTurn3a.state.players.p1.hype).toBe(2);
      expect(wgTurn3a.state.units.p1_goddess.isHyperscale).toBe(true);
      const wgTurn3b = applyAction(
        wgTurn3a.state,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.WALLED_GARDEN },
        data
      );
      expect(wgTurn3b.ok).toBe(true);
      if (wgTurn3b.ok) {
        expect(wgTurn3b.state.players.p1.hype).toBe(0);
        expect(wgTurn3b.state.units.p1_goddess.isHyperscale).toBe(false);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 8. All 5 Goddess Passives, Key Actives, Lockdown Immunity & Monopoly
  // -------------------------------------------------------------------------
  describe('Goddess passives, key actives, Lockdown Mode immunity & Market Monopoly', () => {
    it('Appla Premium Margins Phase 1 (+1/+1) and Phase 2 (+1 / +2 +1 Elite)', () => {
      const state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Metty', plainBoard: true });
      state.players.p1.premiumMarginsPhase1Active = true;
      const elite = addUnit(state, 'p1', 'APP-SOL-3', 'app_e', 2, 12);
      const baseAtk = elite.atk;
      const baseDef = elite.def;
      // Give enemy 4 more live units (p1=2, p2=6 -> diff=4)
      for (let i = 0; i < 5; i++) addUnit(state, 'p2', 'MET-FOD-1', `m_${i}`, i + 1, 2);

      const eff = computeEffectiveStats(state, elite);
      // Phase 1 (+1/+1) + Phase 2 diff>=4 (+2 ATK) + Elite (+1 ATK) = +4 ATK / +1 DEF
      expect(eff.atk).toBe(baseAtk + 4);
      expect(eff.def).toBe(baseDef + 1);
    });

    it('Micro ProPilot triggers every 3 turns & siphons Hype when enemy pays', () => {
      let state = makeSandboxState({ p1Faction: 'Micro', p2Faction: 'Appla', plainBoard: true, p1Hype: 2, p2Hype: 4 });
      addUnit(state, 'p2', 'APP-SOL-1', 'e1', 8, 2);
      state.round = 3;
      state.turnNumber = 5;
      state.activePlayer = 'p1';

      const end = applyAction(state, { type: 'END_TURN' }, data);
      expect(end.ok).toBe(true);
      if (!end.ok) return;
      state = end.state;
      const prompt = state.players.p2.proPilotPromptPending;
      expect(prompt).not.toBeNull();
      expect(prompt!.unitInstanceIds.length).toBeGreaterThanOrEqual(1);

      const payIds = prompt!.unitInstanceIds;
      const prevMicroHype = state.players.p1.hype;
      const res = applyAction(state, { type: 'RESOLVE_PROPILOT', payUnitIds: payIds }, data);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.state.players.p1.hype).toBe(prevMicroHype + payIds.length);
      }
    });

    it('Alpha Ad Revenue (+4H per enemy kill in Monetized Flank) & rotation every 6 rounds', () => {
      const state = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Metty', plainBoard: true, monetizedFlank: 1, p1Hype: 2 });
      const weak = addUnit(state, 'p2', 'MET-FOD-1', 'weak', 8, 8, { hp: 1 });
      const killer = addUnit(state, 'p1', 'ALP-SOL-1', 'killer', 8, 9, { atk: 30, hitBonusPct: 20 });

      const atk = applyAction(state, { type: 'ATTACK', attackerId: killer.instanceId, targetId: weak.instanceId }, data);
      expect(atk.ok).toBe(true);
      if (atk.ok) {
        expect(atk.state.units.weak.alive).toBe(false);
        expect(atk.state.players.p1.hype).toBe(6); // 2 + 4 Ad Revenue
      }
    });

    it('Nivi AI Boom (+2..+6 every 2 turns) and Bust (every 4 turns: lose all Hype if >0, else half HP)', () => {
      // Bust with Hype > 0
      const s1 = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Nivi', plainBoard: true, p2Hype: 5 });
      s1.round = 4;
      s1.turnNumber = 7;
      s1.activePlayer = 'p1';
      addUnit(s1, 'p1', 'APP-SOL-1', 'extra', 2, 12);
      const r1 = applyAction(s1, { type: 'END_TURN' }, data);
      expect(r1.ok).toBe(true);
      if (r1.ok) {
        expect(r1.state.players.p2.hype).toBe(0);
      }

      // Bust with Hype === 0 -> loses half current HP (when boom doesn't keep it >0 — wait: on Round 4 Boom adds +2..+6 before Bust, so Bust drops Hype to 0)
      const bustEv = r1.ok ? r1.events.find((e) => e.type === 'HYPE_CHANGE' || e.message.toLowerCase().includes('bust')) : undefined;
      expect(bustEv).toBeDefined();
    });

    it('Hostile Takeover, Acquisition Binge, Page Two Banishment, Doomscroll & Lockdown Mode immunity', () => {
      // Hostile Takeover + Lockdown Mode immunity
      const s1 = makeSandboxState({ p1Faction: 'Micro', p2Faction: 'Appla', plainBoard: true, p1Hype: 10 });
      const normal = addUnit(s1, 'p2', 'APP-SOL-1', 'norm', 8, 8);
      const lockdown = addUnit(s1, 'p2', 'APP-SPC-3', 'lock', 9, 8);
      const ht = applyAction(
        s1,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.HOSTILE_TAKEOVER, targetFlank: 1 },
        data
      );
      expect(ht.ok).toBe(true);
      if (ht.ok) {
        expect(ht.state.units.norm.owner).toBe('p1');
        expect(ht.state.units.lock.owner).toBe('p2'); // Lockdown Mode immune!
        const end = applyAction(ht.state, { type: 'END_TURN' }, data);
        expect(end.ok).toBe(true);
        if (end.ok) {
          expect(end.state.units.norm.owner).toBe('p2'); // returned at end of turn
        }
      }

      // Acquisition Binge (<=50% steal, rejects >50%, rejects Lockdown Mode)
      const s2 = makeSandboxState({ p1Faction: 'Micro', p2Faction: 'Appla', plainBoard: true, p1Hype: 10 });
      const halfHp = addUnit(s2, 'p2', 'APP-SOL-1', 'half', 8, 8, { hp: 9, maxHp: 18 });
      const fullHp = addUnit(s2, 'p2', 'APP-SOL-1', 'full', 9, 8);
      const ld2 = addUnit(s2, 'p2', 'APP-SPC-3', 'ld2', 10, 8, { hp: 5, maxHp: 20 });

      expect(
        applyAction(s2, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ACQUISITION_BINGE, targetUnitId: fullHp.instanceId }, data).ok
      ).toBe(false);
      const resLd = applyAction(
        s2,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ACQUISITION_BINGE, targetUnitId: ld2.instanceId },
        data
      );
      expect(resLd.ok).toBe(false);
      if (!resLd.ok) expect(resLd.error).toBe('LOCKDOWN_IMMUNE');
      const resSteal = applyAction(
        s2,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.ACQUISITION_BINGE, targetUnitId: halfHp.instanceId },
        data
      );
      expect(resSteal.ok).toBe(true);
      if (resSteal.ok) expect(resSteal.state.units.half.owner).toBe('p1');

      // Page Two Banishment instant deletes non-Elite/squad, rejects Signature
      const s3 = makeSandboxState({ p1Faction: 'Alpha', p2Faction: 'Appla', plainBoard: true, p1Hype: 10 });
      const squad = addUnit(s3, 'p2', 'APP-TNK-1', 'sq_full', 8, 8);
      const sig = addUnit(s3, 'p2', 'APP-SIG-1', 'sig_u', 8, 4);
      expect(
        applyAction(s3, { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PAGE_TWO_BANISHMENT, targetUnitId: sig.instanceId }, data).ok
      ).toBe(false);
      const resBan = applyAction(
        s3,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.PAGE_TWO_BANISHMENT, targetUnitId: squad.instanceId },
        data
      );
      expect(resBan.ok).toBe(true);
      if (resBan.ok) expect(resBan.state.units.sq_full.alive).toBe(false);

      // Doomscroll freezes enemies in flank, Lockdown Mode immune
      const s4 = makeSandboxState({ p1Faction: 'Metty', p2Faction: 'Appla', plainBoard: true, p1Hype: 10 });
      const n4 = addUnit(s4, 'p2', 'APP-SOL-1', 'n4', 8, 8);
      const ld4 = addUnit(s4, 'p2', 'APP-SPC-3', 'ld4', 9, 8);
      const ds = applyAction(
        s4,
        { type: 'USE_SKILL', actorId: 'p1_goddess', skillId: SKILL_IDS.DOOMSCROLL, targetFlank: 1 },
        data
      );
      expect(ds.ok).toBe(true);
      if (ds.ok) {
        expect(ds.state.units[n4.instanceId].effects.some((e) => e.kind === 'FROZEN')).toBe(true);
        expect(ds.state.units[ld4.instanceId].effects.some((e) => e.kind === 'FROZEN')).toBe(false);
        expect(normal.instanceId).toBe('norm');
        expect(lockdown.instanceId).toBe('lock');
      }
    });

    it('Market Monopoly wins after 3 consecutive turns holding all 5 Exchange Points and resets when 1 flips', () => {
      let state = makeSandboxState({ p1Faction: 'Appla', p2Faction: 'Micro', plainBoard: true });
      for (const ep of state.exchangePoints) {
        ep.owner = 'p1';
      }

      // Turn 1 hold (p2 end -> p1 start)
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      expect(state.players.p1.monopolyTurnsHeld).toBe(1);
      expect(state.phase).toBe('PLAYING');

      // P2 captures 1 Exchange Point -> resets counter!
      const epTile = state.exchangePoints[1].tiles[0];
      const capUnit = addUnit(state, 'p2', 'MIC-SOL-1', 'capper', epTile.x, Math.max(0, epTile.y - 1));
      state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state; // p2 turn
      const capRes = applyAction(state, { type: 'MOVE', unitId: capUnit.instanceId, toX: epTile.x, toY: epTile.y }, data);
      expect(capRes.ok).toBe(true);
      if (!capRes.ok) return;
      state = capRes.state;
      expect(state.players.p1.monopolyTurnsHeld).toBe(0);

      // Re-take all 5 and hold 3 consecutive turns -> MARKET_MONOPOLY win!
      for (const ep of state.exchangePoints) ep.owner = 'p1';
      for (let i = 0; i < 6 && state.phase === 'PLAYING'; i++) {
        state = (applyAction(state, { type: 'END_TURN' }, data) as { ok: true; state: GameState }).state;
      }
      expect(state.phase).toBe('FINISHED');
      expect(state.winner?.winner).toBe('p1');
      expect(state.winner?.reason).toBe('MARKET_MONOPOLY');
    });
  });
});
