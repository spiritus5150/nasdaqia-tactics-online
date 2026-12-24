import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildNeutralMarketState,
  formatMarketDate,
  formatMarketUpdateTime,
  getGoddessMarketModifier,
  loadMarketState,
} from '../../src/core/marketFeed';
import type { MarketState } from '../../src/core/types';
import {
  decodeFirestoreRestDocument,
  readFirestoreMarketState,
} from '../../src/firebase/marketClient';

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

  it('formatMarketUpdateTime formats HH:MM:SS cleanly with midnight normalization and feeds statusLabel', async () => {
    expect(formatMarketUpdateTime('2026-12-21T12:44:48-05:00', 'America/New_York')?.startsWith('12:44:48')).toBe(true);
    expect(formatMarketUpdateTime('2026-12-21T12:44:48-05:00', 'America/Los_Angeles')?.startsWith('09:44:48')).toBe(true);
    expect(formatMarketUpdateTime('2026-12-21T05:05:09Z', 'America/New_York')?.startsWith('00:05:09')).toBe(true);
    expect(formatMarketUpdateTime('not-a-date')).toBeNull();
    expect(formatMarketUpdateTime(null)).toBeNull();

    const now = new Date('2026-12-21T18:00:00Z');
    const base = buildNeutralMarketState(now, { source: 'github_actions_cron' });
    const openSnap: MarketState = {
      ...base,
      market_date: '2026-12-21',
      market_session: 'open',
      updated_at_iso: '2026-12-21T12:44:48-05:00',
    };

    const result = await loadMarketState({
      url: '/data/market_state.json',
      now,
      storage: null,
      fetchFn: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => openSnap,
      })) as unknown as typeof fetch,
    });

    expect(result.statusLabel).toMatch(/^OPEN MARKET LIVE \(12\/21\/2026 · \d{2}:\d{2}:\d{2}/);
    expect(formatMarketDate('2026-12-21')).toBe('12/21/2026');
    expect(formatMarketDate('bad')).toBe('bad');
  });

  it('loadMarketState prefers fresher readPrimary (Firestore) and falls back cleanly on null or error', async () => {
    const now = new Date('2026-12-21T21:30:00Z');
    const base = buildNeutralMarketState(now, { source: 'github_actions_cron' });
    const staticSnap: MarketState = {
      ...base,
      market_date: '2026-12-21',
      market_session: 'open',
      updated_at_iso: '2026-12-21T14:00:00-05:00',
      source: 'github_actions_cron',
    };
    const firestoreSnap: MarketState = {
      ...base,
      market_date: '2026-12-21',
      market_session: 'closed',
      fog_of_war_active: true,
      updated_at_iso: '2026-12-21T16:15:00-05:00',
      source: 'firebase_scheduled_close',
    };

    const makeFetch = () =>
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => staticSnap,
      })) as unknown as typeof fetch;

    // Fresher Firestore wins over older static JSON
    const primaryWin = await loadMarketState({
      url: '/data/market_state.json',
      now,
      storage: null,
      fetchFn: makeFetch(),
      readPrimary: async () => firestoreSnap,
    });
    expect(primaryWin.status).toBe('live');
    expect(primaryWin.state.source).toBe('firebase_scheduled_close');
    expect(primaryWin.state.market_session).toBe('closed');

    // Fresher static JSON (e.g. mocked test fixture) wins over older Firestore
    const olderPrimary: MarketState = {
      ...firestoreSnap,
      updated_at_iso: '2026-12-21T09:35:00-05:00',
    };
    const staticWin = await loadMarketState({
      url: '/data/market_state.json',
      now,
      storage: null,
      fetchFn: makeFetch(),
      readPrimary: async () => olderPrimary,
    });
    expect(staticWin.state.source).toBe('github_actions_cron');

    // Fallback when readPrimary returns null
    const nullFallback = await loadMarketState({
      url: '/data/market_state.json',
      now,
      storage: null,
      fetchFn: makeFetch(),
      readPrimary: async () => null,
    });
    expect(nullFallback.status).toBe('live');
    expect(nullFallback.state.source).toBe('github_actions_cron');

    // Fallback when readPrimary rejects
    const errFallback = await loadMarketState({
      url: '/data/market_state.json',
      now,
      storage: null,
      fetchFn: makeFetch(),
      readPrimary: async () => {
        throw new Error('firestore offline');
      },
    });
    expect(errFallback.status).toBe('live');
    expect(errFallback.state.source).toBe('github_actions_cron');
  });

  it('readFirestoreMarketState decodes live Firestore REST JSON (including integerValue strings) and fails cleanly', async () => {
    const restPayload = {
      name: 'projects/silent-xylocarp-xm2sj/databases/nasdaqia-tactics-db/documents/config/market_state',
      fields: {
        schema_version: { stringValue: '1.1.0' },
        updated_at_iso: { stringValue: '2026-12-21T17:12:16-05:00' },
        market_date: { stringValue: '2026-12-21' },
        source: { stringValue: 'firebase_scheduled_close' },
        is_market_holiday: { booleanValue: false },
        market_session: { stringValue: 'closed' },
        fog_of_war_active: { booleanValue: true },
        stale_after_hours: { integerValue: '78' },
        vix: {
          mapValue: {
            fields: {
              close: { integerValue: '17' },
              prev_close: { doubleValue: 17.39 },
              change_pct: { doubleValue: -2.24 },
              regime: { stringValue: 'normal' },
            },
          },
        },
        tickers: {
          mapValue: {
            fields: {
              appla: {
                mapValue: {
                  fields: {
                    symbol: { stringValue: 'AAPL' },
                    close: { doubleValue: 342.01 },
                    prev_close: { doubleValue: 337.76 },
                    daily_change_pct: { doubleValue: 1.26 },
                    trend_5d_pct: { doubleValue: 2.81 },
                    buff_tier: { stringValue: 'green_day' },
                  },
                },
              },
              micro: {
                mapValue: {
                  fields: {
                    symbol: { stringValue: 'MSFT' },
                    close: { doubleValue: 458.76 },
                    prev_close: { doubleValue: 452.15 },
                    daily_change_pct: { doubleValue: 1.46 },
                    trend_5d_pct: { doubleValue: 7.14 },
                    buff_tier: { stringValue: 'green_day' },
                  },
                },
              },
              alpha: {
                mapValue: {
                  fields: {
                    symbol: { stringValue: 'GOOGL' },
                    close: { doubleValue: 290.16 },
                    prev_close: { doubleValue: 282.49 },
                    daily_change_pct: { doubleValue: 2.72 },
                    trend_5d_pct: { doubleValue: 8.84 },
                    buff_tier: { stringValue: 'green_day' },
                  },
                },
              },
              metty: {
                mapValue: {
                  fields: {
                    symbol: { stringValue: 'META' },
                    close: { doubleValue: 722.49 },
                    prev_close: { doubleValue: 712.46 },
                    daily_change_pct: { doubleValue: 1.41 },
                    trend_5d_pct: { doubleValue: 9.61 },
                    buff_tier: { stringValue: 'green_day' },
                  },
                },
              },
              nivi: {
                mapValue: {
                  fields: {
                    symbol: { stringValue: 'NVDA' },
                    close: { doubleValue: 141.44 },
                    prev_close: { doubleValue: 141.22 },
                    daily_change_pct: { doubleValue: 0.16 },
                    trend_5d_pct: { doubleValue: 14.42 },
                    buff_tier: { stringValue: 'neutral_day' },
                  },
                },
              },
            },
          },
        },
        fallback_defaults: {
          mapValue: {
            fields: {
              vix_close: { integerValue: '18' },
              vix_regime: { stringValue: 'normal' },
              daily_change_pct: { integerValue: '0' },
              trend_5d_pct: { integerValue: '0' },
              buff_tier: { stringValue: 'neutral_day' },
            },
          },
        },
      },
    };

    expect(decodeFirestoreRestDocument({})).toBeNull();

    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => restPayload,
    })) as unknown as typeof fetch;

    const decoded = await readFirestoreMarketState({ fetchFn: okFetch });
    expect(decoded).not.toBeNull();
    expect(decoded?.source).toBe('firebase_scheduled_close');
    expect(decoded?.stale_after_hours).toBe(78);
    expect(decoded?.vix.close).toBe(17);
    expect(decoded?.fallback_defaults.vix_close).toBe(18);
    expect(decoded?.fallback_defaults.daily_change_pct).toBe(0);
    expect(decoded?.tickers.appla.close).toBe(342.01);
    expect(decoded?.tickers.nivi.buff_tier).toBe('neutral_day');

    const emptyFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    expect(await readFirestoreMarketState({ fetchFn: emptyFetch })).toBeNull();

    const notFoundFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    expect(await readFirestoreMarketState({ fetchFn: notFoundFetch })).toBeNull();

    const errFetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(await readFirestoreMarketState({ fetchFn: errFetch })).toBeNull();
  });
});
