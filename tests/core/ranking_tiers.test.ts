import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RANKING_CONFIG,
  RANKED_PLAYLISTS,
  RANK_STORAGE_KEY,
  aiDifficultyToRankOpponent,
  applyQuarterlySeasonReset,
  createPlayerRankState,
  ensureCurrentQuarterSeason,
  expectedScore,
  formatShares,
  formatSharesDelta,
  getCurrentQuarterSeasonId,
  getRankBadgeMeta,
  getScaledAiPoolForShares,
  getTierForShares,
  getTierProgress,
  loadRankState,
  rankOpponentToAiDifficulty,
  recordPaperMatch,
  recordTradingMatch,
  resultToScore,
  saveRankState,
  selectScaledRankedAi,
  type RankingConfig,
} from '../../src/core/rankingEngine';

describe('Ranking Tiers v1.1 Engine', () => {
  it('matches public/data/ranking_tiers.json verbatim with DEFAULT_RANKING_CONFIG', () => {
    const jsonPath = resolve(process.cwd(), 'public/data/ranking_tiers.json');
    const diskConfig = JSON.parse(readFileSync(jsonPath, 'utf-8')) as RankingConfig;

    expect(diskConfig.version).toBe('1.1.0');
    expect(diskConfig.unitLabel).toBe('Shares');
    expect(diskConfig.unitSingular).toBe('Share');
    expect(diskConfig.tiers).toHaveLength(7);
    expect(Object.keys(diskConfig.aiOpponents)).toEqual([
      'intern',
      'analyst',
      'quant',
      'grandmaster',
    ]);
    expect(diskConfig).toEqual(DEFAULT_RANKING_CONFIG);
  });

  it('resolves all 7 Wall Street tier boundaries accurately', () => {
    const cases: Array<[number, string]> = [
      [0, 'retail'],
      [999, 'retail'],
      [1000, 'day_trader'],
      [1199, 'day_trader'],
      [1200, 'analyst'],
      [1399, 'analyst'],
      [1400, 'associate'],
      [1599, 'associate'],
      [1600, 'portfolio_manager'],
      [1799, 'portfolio_manager'],
      [1800, 'hedge_fund'],
      [1999, 'hedge_fund'],
      [2000, 'market_maker'],
      [2500, 'market_maker'],
    ];

    for (const [shares, expectedTierId] of cases) {
      expect(getTierForShares(shares).id).toBe(expectedTierId);
    }
  });

  it('computes tier progress and handles Market Maker ceiling', () => {
    const retailProg = getTierProgress(900);
    expect(retailProg.currentTier.id).toBe('retail');
    expect(retailProg.nextTier?.id).toBe('day_trader');
    expect(retailProg.sharesToNext).toBe(100);
    expect(retailProg.progressPct).toBe(90);

    const mmProg = getTierProgress(2250);
    expect(mmProg.currentTier.id).toBe('market_maker');
    expect(mmProg.nextTier).toBeNull();
    expect(mmProg.sharesToNext).toBe(0);
    expect(mmProg.progressPct).toBe(100);
  });

  it('formats Shares balances and deltas cleanly', () => {
    expect(formatShares(1)).toBe('1 Share');
    expect(formatShares(0)).toBe('0 Shares');
    expect(formatShares(1000)).toBe('1,000 Shares');
    expect(formatSharesDelta(24)).toBe('+24 Shares');
    expect(formatSharesDelta(-12)).toBe('-12 Shares');
    expect(formatSharesDelta(1)).toBe('+1 Share');
    expect(formatSharesDelta(0)).toBe('0 Shares');
    expect(resultToScore('win')).toBe(1);
    expect(resultToScore('draw')).toBe(0.5);
    expect(resultToScore('loss')).toBe(0);
    expect(expectedScore(1000, 1000)).toBeCloseTo(0.5, 5);
  });

  it('maps UI AI difficulties to canonical ranking AI opponents', () => {
    expect(aiDifficultyToRankOpponent('easy')).toBe('intern');
    expect(aiDifficultyToRankOpponent('standard')).toBe('analyst');
    expect(aiDifficultyToRankOpponent('quant_pro')).toBe('quant');
    expect(aiDifficultyToRankOpponent('grandmaster')).toBe('grandmaster');
  });

  it('scores Paper Trading (SIM) matches with placement K=32, standard K=16, and AI rating gap', () => {
    const initial = createPlayerRankState('2026-Q4');
    expect(initial.paper.shares).toBe(900);

    // Beating Intern (900) vs Grandmaster (1900) from 900 Shares
    const vsIntern = recordPaperMatch(initial, { aiDifficulty: 'intern', result: 'win' });
    const vsGrandmaster = recordPaperMatch(initial, { aiDifficulty: 'grandmaster', result: 'win' });

    expect(vsIntern.summary.counted).toBe(true);
    expect(vsIntern.summary.sharesDelta).toBe(16); // K=32 * (1 - 0.5) = 16
    expect(vsGrandmaster.summary.sharesDelta).toBeGreaterThan(vsIntern.summary.sharesDelta);
    expect(vsGrandmaster.summary.sharesDelta).toBe(32); // nearly 0 expected score -> +32

    // After 10 placement games, K drops to 16 (expected 0.5 -> +8 vs equal AI)
    let state = initial;
    for (let i = 0; i < 10; i++) {
      state = recordPaperMatch(state, { aiDifficulty: 'intern', result: 'draw' }).state;
    }
    expect(state.paper.gamesPlayed).toBe(10);
    expect(state.paper.shares).toBe(900);
    const postPlacementWin = recordPaperMatch(state, { aiDifficulty: 'intern', result: 'win' });
    expect(postPlacementWin.summary.sharesDelta).toBe(8); // K=16 * (1 - 0.5) = 8
  });

  it('enforces Trading Rank (LIVE) IPO Placement, Turn-3 minimum, map weights, and 24h dampening', () => {
    const initial = createPlayerRankState('2026-Q4');
    const baseBadge = getRankBadgeMeta(initial.trading, 'trading');
    expect(baseBadge.inPlacement).toBe(true);
    expect(baseBadge.tierName).toBe('IPO Placement');
    expect(baseBadge.shares).toBe(1000);

    // Turn-3 minimum guardrail: round 2 does not count
    const shortMatch = recordTradingMatch(initial, {
      opponentId: 'peer_a',
      opponentShares: 1000,
      result: 'win',
      turnCount: 2,
      mapTier: 'medium_ranked',
      now: 1_000_000,
    });
    expect(shortMatch.summary.counted).toBe(false);
    expect(shortMatch.summary.sharesDelta).toBe(0);
    expect(shortMatch.summary.reason).toContain('3');
    expect(shortMatch.state.trading.gamesPlayed).toBe(0);

    // Map tier weight: small (0.85) yields smaller delta than medium_ranked (1.0)
    const smallWin = recordTradingMatch(initial, {
      opponentId: 'peer_small',
      opponentShares: 1000,
      result: 'win',
      turnCount: 5,
      mapTier: 'small',
      now: 1_000_000,
    });
    const mediumWin = recordTradingMatch(initial, {
      opponentId: 'peer_med',
      opponentShares: 1000,
      result: 'win',
      turnCount: 5,
      mapTier: 'medium_ranked',
      now: 1_000_000,
    });
    expect(smallWin.summary.sharesDelta).toBe(17); // 40 * 0.5 * 0.85 = 17
    expect(mediumWin.summary.sharesDelta).toBe(20); // 40 * 0.5 * 1.0 = 20

    // 24h repeat-opponent dampening kicks in after 3 matches against the same opponent
    let state = initial;
    for (let i = 0; i < 3; i++) {
      const res = recordTradingMatch(state, {
        opponentId: 'same_rival',
        opponentShares: state.trading.shares,
        result: 'win',
        turnCount: 6,
        mapTier: 'medium_ranked',
        now: 10_000_000 + i * 60_000,
      });
      expect(res.summary.dampened).toBe(false);
      state = res.state;
    }
    const fourthSame = recordTradingMatch(state, {
      opponentId: 'same_rival',
      opponentShares: state.trading.shares,
      result: 'win',
      turnCount: 6,
      mapTier: 'medium_ranked',
      now: 10_000_000 + 3 * 60_000,
    });
    expect(fourthSame.summary.dampened).toBe(true);
    expect(fourthSame.summary.sharesDelta).toBe(5); // 40 * 0.5 * 0.25 = 5

    // Completing 5th placement match exits IPO Placement and switches to K=24
    const fifth = recordTradingMatch(fourthSame.state, {
      opponentId: 'fresh_rival',
      opponentShares: fourthSame.state.trading.shares,
      result: 'win',
      turnCount: 6,
      mapTier: 'medium_ranked',
      now: 10_000_000 + 4 * 60_000,
    });
    expect(fifth.summary.badge.inPlacement).toBe(false);
    expect(fifth.state.trading.gamesPlayed).toBe(5);

    const sixth = recordTradingMatch(fifth.state, {
      opponentId: 'another_rival',
      opponentShares: fifth.state.trading.shares,
      result: 'win',
      turnCount: 6,
      mapTier: 'medium_ranked',
      now: 10_000_000 + 5 * 60_000,
    });
    expect(sixth.summary.sharesDelta).toBe(12); // K=24 * 0.5 = 12
  });

  it('tracks Bull Run / Bear Market streaks and Quarterly Earnings Season soft reset', () => {
    let state = createPlayerRankState('2026-Q3');
    for (let i = 0; i < 3; i++) {
      state = recordPaperMatch(state, { aiDifficulty: 'quant', result: 'win' }).state;
    }
    expect(getRankBadgeMeta(state.paper, 'paper').streakLabel).toBe('Bull Run (3W)');

    for (let i = 0; i < 3; i++) {
      state = recordPaperMatch(state, { aiDifficulty: 'intern', result: 'loss' }).state;
    }
    expect(getRankBadgeMeta(state.paper, 'paper').streakLabel).toBe('Bear Market (3L)');

    // Seed Trading Rank at 1600 and advance quarter -> soft reset halfway toward 1000 (= 1300)
    state.trading.shares = 1600;
    state.trading.peakShares = 1720;
    state.trading.gamesPlayed = 12;
    state.trading.wins = 8;
    state.trading.losses = 4;

    const reset = applyQuarterlySeasonReset(state, '2026-Q4');
    expect(reset.seasonId).toBe('2026-Q4');
    expect(reset.trading.shares).toBe(1300);
    expect(reset.trading.gamesPlayed).toBe(0);
    expect(reset.seasonHistory).toHaveLength(1);
    expect(reset.seasonHistory[0].seasonId).toBe('2026-Q3');
    expect(reset.seasonHistory[0].peakTierId).toBe('portfolio_manager');

    // ensureCurrentQuarterSeason auto-rolls when date enters next quarter
    const q1Date = new Date('2027-01-15T12:00:00Z');
    expect(getCurrentQuarterSeasonId(q1Date)).toBe('2027-Q1');
    const rolled = ensureCurrentQuarterSeason(reset, q1Date);
    expect(rolled.rolledOver).toBe(true);
    expect(rolled.state.seasonId).toBe('2027-Q1');
    expect(rolled.state.trading.shares).toBe(1150); // 1000 + (1300 - 1000) * 0.5
  });

  it('roundtrips rank state through storage and recovers from corrupt JSON', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    const initial = createPlayerRankState(getCurrentQuarterSeasonId());
    const afterWin = recordPaperMatch(initial, { aiDifficulty: 'analyst', result: 'win' }).state;
    expect(saveRankState(afterWin, mockStorage)).toBe(true);
    expect(store.has(RANK_STORAGE_KEY)).toBe(true);

    const loaded = loadRankState(mockStorage);
    expect(loaded.paper.shares).toBe(afterWin.paper.shares);
    expect(loaded.paper.wins).toBe(1);

    // Corrupt JSON falls back cleanly to default state
    store.set(RANK_STORAGE_KEY, '{not-valid-json');
    const recovered = loadRankState(mockStorage);
    expect(recovered.paper.shares).toBe(DEFAULT_RANKING_CONFIG.tracks.paper.startingShares);
    expect(recovered.trading.shares).toBe(DEFAULT_RANKING_CONFIG.tracks.trading.startingShares);
  });

  it('exposes Small-Cap, Mid-Cap, and Large-Cap playlists and scales random AI upward with player Shares', () => {
    expect(RANKED_PLAYLISTS.map((p) => p.name)).toEqual(['Small-Cap', 'Mid-Cap', 'Large-Cap']);
    expect(RANKED_PLAYLISTS.map((p) => p.id)).toEqual(['small', 'medium_ranked', 'large']);

    expect(rankOpponentToAiDifficulty('intern')).toBe('easy');
    expect(rankOpponentToAiDifficulty('analyst')).toBe('standard');
    expect(rankOpponentToAiDifficulty('quant')).toBe('quant_pro');
    expect(rankOpponentToAiDifficulty('grandmaster')).toBe('grandmaster');

    // Retail (900): Intern (65%) / Analyst (35%)
    const lowPool = getScaledAiPoolForShares(900);
    expect(lowPool.map((c) => c.opponent.id)).toEqual(['intern', 'analyst']);
    expect(selectScaledRankedAi(900, DEFAULT_RANKING_CONFIG, () => 0.1).opponent.id).toBe('intern');
    expect(selectScaledRankedAi(900, DEFAULT_RANKING_CONFIG, () => 0.9).opponent.id).toBe('analyst');

    // Day Trader / Analyst (1200): Intern / Analyst / Quant
    expect(getScaledAiPoolForShares(1200).map((c) => c.opponent.id)).toEqual([
      'intern',
      'analyst',
      'quant',
    ]);

    // Associate / Portfolio Manager (1500): Analyst / Quant / Grandmaster
    expect(getScaledAiPoolForShares(1500).map((c) => c.opponent.id)).toEqual([
      'analyst',
      'quant',
      'grandmaster',
    ]);

    // Hedge Fund / Market Maker (1850): Quant (30%) / Grandmaster (70%)
    const highPool = getScaledAiPoolForShares(1850);
    expect(highPool.map((c) => c.opponent.id)).toEqual(['quant', 'grandmaster']);
    expect(selectScaledRankedAi(1850, DEFAULT_RANKING_CONFIG, () => 0.1).opponent.id).toBe('quant');
    expect(selectScaledRankedAi(1850, DEFAULT_RANKING_CONFIG, () => 0.8).opponent.id).toBe('grandmaster');
  });
});
