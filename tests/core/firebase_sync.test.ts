import { describe, expect, it } from 'vitest';
import {
  CAREER_STATS_STORAGE_KEY,
  FACTION_LIST,
  MAX_MERGED_SAVED_ARMIES,
  MAX_RECENT_MATCHES,
  TRADER_HANDLE_MAX_LEN,
  TRADER_HANDLE_MIN_LEN,
  createEmptyCareerStats,
  createPlayerRankState,
  getFavoriteGoddess,
  loadCareerStats,
  mergeCareerStats,
  mergeRankStates,
  mergeSavedArmies,
  recordCareerMatch,
  recordPaperMatch,
  recordTradingMatch,
  sanitizeTraderHandle,
  saveCareerStats,
  validateTraderHandle,
  type SavedArmyMergeItem,
} from '../../src/core';
import {
  findMatchingTickets,
  getTicketCreatedAtMs,
  type RankedQueueTicket,
} from '../../src/firebase/matchmaking';

function makeMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeTicket(overrides: Partial<RankedQueueTicket> = {}): RankedQueueTicket {
  return {
    ticketId: 'ticket_1',
    playlistId: 'medium_ranked',
    status: 'waiting',
    hostUid: 'host_a',
    hostHandle: 'AlphaBull',
    hostShares: 1000,
    guestUid: '',
    guestHandle: '',
    guestShares: 0,
    roomCode: 'ABCD',
    mapId: 'exchange_floor',
    matchSeed: 42,
    pendingClaimBy: '',
    pendingWinnerUid: '',
    winnerUid: '',
    endReason: '',
    hostTradingClaimed: false,
    guestTradingClaimed: false,
    createdAt: null,
    updatedAt: null,
    createdAtMs: 1_700_000_000_000,
    ...overrides,
  };
}

describe('Trader Handle Sanitization & Validation', () => {
  it('sanitizes valid handles, trims whitespace, collapses spaces, strips invalid chars, and enforces max length', () => {
    expect(sanitizeTraderHandle('  Bull_Runner-01.X  ')).toBe('Bull_Runner-01.X');
    expect(sanitizeTraderHandle('Wall   Street   King')).toBe('Wall Street King');
    expect(sanitizeTraderHandle('Bull$%#@!Trader')).toBe('BullTrader');
    expect(sanitizeTraderHandle('A'.repeat(40))).toHaveLength(TRADER_HANDLE_MAX_LEN);
  });

  it('falls back to "Trader" when sanitized handle is too short or empty', () => {
    expect(sanitizeTraderHandle('')).toBe('Trader');
    expect(sanitizeTraderHandle('   ')).toBe('Trader');
    expect(sanitizeTraderHandle('A')).toBe('Trader');
    expect(sanitizeTraderHandle('$$$!!!')).toBe('Trader');
  });

  it('validates handles for length, allowed characters, and trimming', () => {
    expect(validateTraderHandle('  Quant_99.v2-A  ')).toEqual({
      ok: true,
      handle: 'Quant_99.v2-A',
    });

    const tooShort = validateTraderHandle('X');
    expect(tooShort.ok).toBe(false);
    expect(tooShort.error).toContain(`${TRADER_HANDLE_MIN_LEN}`);

    const tooLong = validateTraderHandle('LongTraderNameExceeding24Chars');
    expect(tooLong.ok).toBe(false);
    expect(tooLong.handle).toHaveLength(TRADER_HANDLE_MAX_LEN);
    expect(tooLong.error).toContain(`${TRADER_HANDLE_MAX_LEN}`);

    const invalidChars = validateTraderHandle('Trader@WallSt!');
    expect(invalidChars.ok).toBe(false);
    expect(invalidChars.error).toBeTruthy();
  });
});

describe('Career Stats Engine & Persistence', () => {
  it('creates an empty career stats structure with all 5 Goddess factions initialized', () => {
    const stats = createEmptyCareerStats();
    expect(stats.version).toBe('1.0.0');
    expect(stats.totalMatches).toBe(0);
    expect(stats.wins).toBe(0);
    expect(stats.losses).toBe(0);
    expect(stats.totalDamageDealt).toBe(0);
    expect(stats.totalExchangesCaptured).toBe(0);
    expect(stats.totalHyperscales).toBe(0);
    expect(stats.recentMatches).toEqual([]);
    for (const faction of FACTION_LIST) {
      expect(stats.goddessStats[faction]).toEqual({
        matches: 0,
        wins: 0,
        losses: 0,
        damageDealt: 0,
        hyperscales: 0,
      });
    }
    expect(getFavoriteGoddess(stats)).toBe('');
  });

  it('records matches, updates goddess stats, determines favorite goddess with tie-breakers, and caps recentMatches', () => {
    let stats = createEmptyCareerStats();
    stats = recordCareerMatch(stats, {
      matchId: 'm1',
      mode: 'ranked_skirmish',
      faction: 'Nivi',
      opponentFaction: 'Appla',
      result: 'win',
      rounds: 9,
      damageDealt: 450,
      exchangesCaptured: 3,
      hyperscales: 2,
      playedAtIso: '2026-12-01T10:00:00.000Z',
    });
    stats = recordCareerMatch(stats, {
      matchId: 'm2',
      mode: 'ranked_online',
      faction: 'Appla',
      opponentFaction: 'Micro',
      result: 'loss',
      rounds: 12,
      damageDealt: 500,
      exchangesCaptured: 2,
      hyperscales: 1,
      playedAtIso: '2026-12-02T10:00:00.000Z',
    });

    expect(stats.totalMatches).toBe(2);
    expect(stats.wins).toBe(1);
    expect(stats.losses).toBe(1);
    expect(stats.totalDamageDealt).toBe(950);
    expect(stats.totalExchangesCaptured).toBe(5);
    expect(stats.totalHyperscales).toBe(3);
    expect(stats.goddessStats.Nivi).toEqual({
      matches: 1,
      wins: 1,
      losses: 0,
      damageDealt: 450,
      hyperscales: 2,
    });
    // Both Nivi and Appla have 1 match; Nivi has 1 win vs Appla's 0 wins.
    expect(getFavoriteGoddess(stats)).toBe('Nivi');

    // Add 18 more matches with Appla so recentMatches caps at MAX_RECENT_MATCHES (15)
    for (let i = 0; i < 18; i++) {
      stats = recordCareerMatch(stats, {
        matchId: `bulk_${i}`,
        mode: 'skirmish',
        faction: 'Appla',
        opponentFaction: 'Alpha',
        result: 'win',
        rounds: 6,
        damageDealt: 100,
        exchangesCaptured: 1,
        playedAtIso: `2026-12-${String(i + 3).padStart(2, '0')}T12:00:00.000Z`,
      });
    }
    expect(stats.totalMatches).toBe(20);
    expect(stats.recentMatches).toHaveLength(MAX_RECENT_MATCHES);
    expect(stats.recentMatches[0].matchId).toBe('bulk_17');
    expect(getFavoriteGoddess(stats)).toBe('Appla');
  });

  it('roundtrips loadCareerStats and saveCareerStats cleanly with custom storage', () => {
    const storage = makeMemoryStorage();
    expect(loadCareerStats(storage).totalMatches).toBe(0);

    let stats = createEmptyCareerStats();
    stats = recordCareerMatch(stats, {
      matchId: 'rt_1',
      mode: 'ranked_online',
      faction: 'Metty',
      opponentFaction: 'Nivi',
      result: 'win',
      rounds: 8,
      damageDealt: 620,
      exchangesCaptured: 4,
      hyperscales: 1,
      playedAtIso: '2026-12-10T08:30:00.000Z',
    });

    saveCareerStats(stats, storage);
    expect(storage.store.has(CAREER_STATS_STORAGE_KEY)).toBe(true);

    const loaded = loadCareerStats(storage);
    expect(loaded).toEqual(stats);

    // Corrupt JSON recovers gracefully
    storage.setItem(CAREER_STATS_STORAGE_KEY, '{not-valid-json');
    expect(loadCareerStats(storage)).toEqual(createEmptyCareerStats());
  });
});

describe('Cross-Device Cloud Merge (Career Stats, Rank States, Saved Armies)', () => {
  it('mergeCareerStats preserves higher progress per goddess and deduplicates recent matches', () => {
    let local = createEmptyCareerStats();
    local = recordCareerMatch(local, {
      matchId: 'shared_1',
      mode: 'ranked_skirmish',
      faction: 'Nivi',
      opponentFaction: 'Appla',
      result: 'win',
      rounds: 7,
      damageDealt: 300,
      exchangesCaptured: 2,
      hyperscales: 1,
      playedAtIso: '2026-12-01T10:00:00.000Z',
    });
    local = recordCareerMatch(local, {
      matchId: 'local_only',
      mode: 'ranked_skirmish',
      faction: 'Nivi',
      opponentFaction: 'Micro',
      result: 'win',
      rounds: 8,
      damageDealt: 400,
      exchangesCaptured: 3,
      hyperscales: 2,
      playedAtIso: '2026-12-03T10:00:00.000Z',
    });

    let cloud = createEmptyCareerStats();
    cloud = recordCareerMatch(cloud, {
      matchId: 'shared_1',
      mode: 'ranked_skirmish',
      faction: 'Nivi',
      opponentFaction: 'Appla',
      result: 'win',
      rounds: 7,
      damageDealt: 300,
      exchangesCaptured: 2,
      hyperscales: 1,
      playedAtIso: '2026-12-01T10:00:00.000Z',
    });
    cloud = recordCareerMatch(cloud, {
      matchId: 'cloud_only',
      mode: 'ranked_online',
      faction: 'Alpha',
      opponentFaction: 'Metty',
      result: 'loss',
      rounds: 11,
      damageDealt: 550,
      exchangesCaptured: 5,
      hyperscales: 1,
      playedAtIso: '2026-12-04T10:00:00.000Z',
    });

    const merged = mergeCareerStats(local, cloud);
    expect(merged.goddessStats.Nivi.matches).toBe(2);
    expect(merged.goddessStats.Alpha.matches).toBe(1);
    expect(merged.totalMatches).toBe(3);
    expect(merged.wins).toBe(2);
    expect(merged.losses).toBe(1);
    expect(merged.totalDamageDealt).toBe(1250);
    expect(merged.totalExchangesCaptured).toBe(7);
    expect(merged.totalHyperscales).toBe(4);
    expect(merged.recentMatches.map((m) => m.matchId)).toEqual([
      'cloud_only',
      'local_only',
      'shared_1',
    ]);
  });

  it('mergeRankStates selects higher gamesPlayed per track and preserves highest peakShares', () => {
    const base = createPlayerRankState('2026-Q4');

    // Local has more paper games played
    let local = recordPaperMatch(base, { aiDifficulty: 'grandmaster', result: 'win' }).state;
    local = recordPaperMatch(local, { aiDifficulty: 'grandmaster', result: 'win' }).state;

    // Cloud has more trading games played and higher peak paper shares
    let cloud = recordTradingMatch(base, {
      opponentId: 'opp_1',
      opponentShares: 1200,
      result: 'win',
    }).state;
    cloud = recordTradingMatch(cloud, {
      opponentId: 'opp_2',
      opponentShares: 1250,
      result: 'win',
    }).state;
    cloud = {
      ...cloud,
      paper: {
        ...cloud.paper,
        peakShares: 1850,
      },
    };

    const merged = mergeRankStates(local, cloud);
    expect(merged.paper.gamesPlayed).toBe(2);
    expect(merged.paper.shares).toBe(local.paper.shares);
    expect(merged.paper.peakShares).toBe(1850);
    expect(merged.trading.gamesPlayed).toBe(2);
    expect(merged.trading.shares).toBe(cloud.trading.shares);
  });

  it('mergeSavedArmies deduplicates by id keeping newer updatedAtIso, sorts newest first, and caps at 20', () => {
    interface TestArmy extends SavedArmyMergeItem {
      name: string;
    }

    const local: TestArmy[] = [
      { id: 'a1', name: 'Old Local A1', updatedAtIso: '2026-12-01T10:00:00.000Z' },
      { id: 'a2', name: 'New Local A2', updatedAtIso: '2026-12-05T10:00:00.000Z' },
    ];
    const cloud: TestArmy[] = [
      { id: 'a1', name: 'New Cloud A1', updatedAtIso: '2026-12-06T10:00:00.000Z' },
      { id: 'a2', name: 'Old Cloud A2', updatedAtIso: '2026-12-02T10:00:00.000Z' },
      { id: 'a3', name: 'Cloud Only A3', updatedAtIso: '2026-12-04T10:00:00.000Z' },
    ];

    const merged = mergeSavedArmies(local, cloud);
    expect(merged.map((a) => `${a.id}:${a.name}`)).toEqual([
      'a1:New Cloud A1',
      'a2:New Local A2',
      'a3:Cloud Only A3',
    ]);

    // Verify 20-item cap
    const manyLocal: TestArmy[] = Array.from({ length: 15 }, (_, i) => ({
      id: `loc_${i}`,
      name: `Local ${i}`,
      updatedAtIso: `2026-12-01T${String(i).padStart(2, '0')}:00:00.000Z`,
    }));
    const manyCloud: TestArmy[] = Array.from({ length: 15 }, (_, i) => ({
      id: `cld_${i}`,
      name: `Cloud ${i}`,
      updatedAtIso: `2026-12-02T${String(i).padStart(2, '0')}:00:00.000Z`,
    }));
    const capped = mergeSavedArmies(manyLocal, manyCloud);
    expect(capped).toHaveLength(MAX_MERGED_SAVED_ARMIES);
    expect(capped[0].id).toBe('cld_14');
  });
});

describe('Ranked Online Matchmaking Ticket Matching', () => {
  it('excludes own tickets, non-waiting tickets, already-claimed tickets, and out-of-window tickets', () => {
    const tickets: RankedQueueTicket[] = [
      makeTicket({ ticketId: 'own', hostUid: 'me', hostShares: 1000 }),
      makeTicket({ ticketId: 'matched', hostUid: 'u2', status: 'matched', hostShares: 1000 }),
      makeTicket({ ticketId: 'cancelled', hostUid: 'u3', status: 'cancelled', hostShares: 1000 }),
      makeTicket({ ticketId: 'has_guest', hostUid: 'u4', guestUid: 'g1', hostShares: 1000 }),
      makeTicket({ ticketId: 'too_far', hostUid: 'u5', hostShares: 1500 }),
      makeTicket({ ticketId: 'valid', hostUid: 'u6', hostShares: 1120 }),
    ];

    const matches = findMatchingTickets(tickets, 'me', 1000, 250);
    expect(matches.map((t) => t.ticketId)).toEqual(['valid']);
  });

  it('sorts compatible tickets by closest Shares first, then oldest createdAt timestamp (FIFO)', () => {
    const tickets: RankedQueueTicket[] = [
      makeTicket({
        ticketId: 'far_old',
        hostUid: 'u1',
        hostShares: 1200,
        createdAt: { toMillis: () => 1000 },
      }),
      makeTicket({
        ticketId: 'close_new',
        hostUid: 'u2',
        hostShares: 1050,
        createdAt: { toMillis: () => 5000 },
      }),
      makeTicket({
        ticketId: 'close_old',
        hostUid: 'u3',
        hostShares: 950, // same 50-share delta as close_new
        createdAt: { toMillis: () => 2000 },
      }),
      makeTicket({
        ticketId: 'exact',
        hostUid: 'u4',
        hostShares: 1000,
        createdAtMs: 9000,
      }),
    ];

    expect(getTicketCreatedAtMs(tickets[0])).toBe(1000);
    expect(getTicketCreatedAtMs(tickets[3])).toBe(9000);

    const matches = findMatchingTickets(tickets, 'me', 1000, 300);
    expect(matches.map((t) => t.ticketId)).toEqual([
      'exact',
      'close_old',
      'close_new',
      'far_old',
    ]);
  });

  it('filters waiting tickets by requiredMapId when matchmaking for a limited-time board', () => {
    const tickets: RankedQueueTicket[] = [
      makeTicket({
        ticketId: 'regular',
        hostUid: 'u1',
        hostShares: 1000,
        mapId: 'medium_ipo_trading_floor',
      }),
      makeTicket({
        ticketId: 'holiday',
        hostUid: 'u2',
        hostShares: 1020,
        mapId: 'medium_polar_express_depot',
      }),
      makeTicket({
        ticketId: 'holiday_legacy',
        hostUid: 'u4',
        hostShares: 1015,
        mapId: 'medium_holiday_exchange',
      }),
      makeTicket({
        ticketId: 'nye',
        hostUid: 'u3',
        hostShares: 1010,
        mapId: 'medium_new_years_2027',
      }),
    ];

    expect(
      findMatchingTickets(tickets, 'me', 1000, 300, 'medium_polar_express_depot').map((t) => t.ticketId)
    ).toEqual(['holiday_legacy', 'holiday']);
    expect(
      findMatchingTickets(tickets, 'me', 1000, 300, 'medium_holiday_exchange').map((t) => t.ticketId)
    ).toEqual(['holiday_legacy', 'holiday']);
    expect(
      findMatchingTickets(tickets, 'me', 1000, 300, 'medium_new_years_2027').map((t) => t.ticketId)
    ).toEqual(['nye']);
    expect(findMatchingTickets(tickets, 'me', 1000, 300).map((t) => t.ticketId)).toEqual([
      'regular',
      'nye',
      'holiday_legacy',
      'holiday',
    ]);
  });
});
