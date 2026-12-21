import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildNeutralMarketState,
  getGoddessMarketModifier,
  loadMarketState,
} from '../../src/core/marketFeed';
import type { MarketState } from '../../src/core/types';

describe('v1.16.1 Audio SW Bypass & Daily Market Feed Regressions', () => {
  const rootDir = process.cwd();

  it('public/sw.js bumps shell cache to v13, removes media cache bloat, purges old caches, bypasses /assets/audio/, and uses no-store', () => {
    const swText = fs.readFileSync(path.resolve(rootDir, 'public/sw.js'), 'utf8');
    expect(swText).toContain("const CACHE_NAME = 'nasdaqia-shell-v13'");
    expect(swText).not.toContain('nasdaqia-media-v1');
    expect(swText).toContain('.filter((k) => k !== CACHE_NAME)');
    expect(swText).toContain("/assets/audio/");
    expect(swText).toContain("cache: 'no-store'");
  });

  it('loadMarketState requests data/market_state.json with { cache: "no-store" }', async () => {
    const now = new Date('2026-12-21T15:00:00Z');
    const sample = buildNeutralMarketState(now, { source: 'github_actions_cron' });
    const mockFetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => sample,
    })) as unknown as typeof fetch;

    const result = await loadMarketState({
      url: '/data/market_state.json',
      now,
      fetchFn: mockFetch,
      storage: null,
    });

    expect(result.status).toBe('live');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith('/data/market_state.json', { cache: 'no-store' });
  });

  it('getGoddessMarketModifier maps all 5 canonical buff tiers accurately', () => {
    const now = new Date('2026-12-21T15:00:00Z');
    const base = buildNeutralMarketState(now, { source: 'github_actions_cron' });
    const mixed: MarketState = {
      ...base,
      tickers: {
        appla: { ...base.tickers.appla, daily_change_pct: 4.2, buff_tier: 'bull_surge' },
        micro: { ...base.tickers.micro, daily_change_pct: 1.4, buff_tier: 'green_day' },
        alpha: { ...base.tickers.alpha, daily_change_pct: 0.1, buff_tier: 'neutral_day' },
        metty: { ...base.tickers.metty, daily_change_pct: -1.6, buff_tier: 'red_day' },
        nivi: { ...base.tickers.nivi, daily_change_pct: -4.5, buff_tier: 'bear_crash' },
      },
    };

    expect(getGoddessMarketModifier(mixed, 'Appla')).toMatchObject({ atk: 2, def: 2, startingHype: 1 });
    expect(getGoddessMarketModifier(mixed, 'Micro')).toMatchObject({ atk: 1, def: 1, startingHype: 0 });
    expect(getGoddessMarketModifier(mixed, 'Alpha')).toMatchObject({ atk: 0, def: 0, startingHype: 0 });
    expect(getGoddessMarketModifier(mixed, 'Metty')).toMatchObject({ atk: -1, def: -1, startingHype: 0 });
    expect(getGoddessMarketModifier(mixed, 'Nivi')).toMatchObject({ atk: -2, def: -2, startingHype: 0 });
  });
});
