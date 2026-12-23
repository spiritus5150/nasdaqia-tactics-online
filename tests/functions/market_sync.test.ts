import { describe, expect, it, vi } from 'vitest';
import {
  FALLBACK_DEFAULTS,
  REGION,
  SCHEMA_VERSION,
  STALE_AFTER_HOURS,
  TIME_ZONE,
  computeBuffTier,
  computeVixRegime,
  determineSession,
  fetchSymbolChartSeries,
  getNyseHolidays,
  isNyseHoliday,
  runMarketSync,
  syncMarketClose,
  syncMarketMidday,
  syncMarketNow,
  syncMarketOpen,
  validateMarketSnapshot,
// @ts-expect-error -- Untyped ESM Cloud Functions module (no .d.ts declarations)
} from '../../functions/marketSync.js';

function makeYahooChartPayload(closes: number[], startEpochSec = 1796832000) {
  // Space timestamps by 1 calendar day (skipping weekends is not needed for test dates as long as unique ET dates)
  const timestamp = closes.map((_, i) => startEpochSec + i * 86_400);
  return {
    chart: {
      result: [
        {
          timestamp,
          indicators: {
            quote: [{ close: closes }],
          },
        },
      ],
    },
  };
}

function makeMockFirestore(initialDoc: Record<string, unknown> | null = null) {
  let stored = initialDoc ? structuredClone(initialDoc) : null;
  const setSpy = vi.fn(async (next: Record<string, unknown>) => {
    stored = structuredClone(next);
  });
  const getSpy = vi.fn(async () => ({
    exists: stored !== null,
    data: () => (stored ? structuredClone(stored) : undefined),
  }));
  const docSpy = vi.fn(() => ({
    get: getSpy,
    set: setSpy,
  }));
  return {
    db: { doc: docSpy },
    docSpy,
    getSpy,
    setSpy,
    readStored: () => stored,
  };
}

describe('Firebase Cloud Functions v2 marketSync', () => {
  it('exports 3 scheduled weekday PT functions in us-east1 plus syncMarketNow', () => {
    expect(REGION).toBe('us-east1');
    expect(TIME_ZONE).toBe('America/Los_Angeles');

    const openEp = (syncMarketOpen as unknown as { __endpoint: Record<string, any> }).__endpoint;
    const middayEp = (syncMarketMidday as unknown as { __endpoint: Record<string, any> }).__endpoint;
    const closeEp = (syncMarketClose as unknown as { __endpoint: Record<string, any> }).__endpoint;
    const nowEp = (syncMarketNow as unknown as { __endpoint: Record<string, any> }).__endpoint;

    expect(openEp.scheduleTrigger.schedule).toBe('55 6 * * 1-5');
    expect(openEp.scheduleTrigger.timeZone).toBe('America/Los_Angeles');
    expect(openEp.region).toContain('us-east1');

    expect(middayEp.scheduleTrigger.schedule).toBe('15 9,11 * * 1-5');
    expect(middayEp.scheduleTrigger.timeZone).toBe('America/Los_Angeles');
    expect(middayEp.region).toContain('us-east1');

    expect(closeEp.scheduleTrigger.schedule).toBe('15 13 * * 1-5');
    expect(closeEp.scheduleTrigger.timeZone).toBe('America/Los_Angeles');
    expect(closeEp.region).toContain('us-east1');

    expect(nowEp.httpsTrigger).toBeDefined();
    expect(nowEp.region).toContain('us-east1');
  });

  it('maps buff_tier and VIX regime boundaries identically to canon', () => {
    expect(computeBuffTier(3.0)).toBe('bull_surge');
    expect(computeBuffTier(2.99)).toBe('green_day');
    expect(computeBuffTier(0.75)).toBe('green_day');
    expect(computeBuffTier(0.74)).toBe('neutral_day');
    expect(computeBuffTier(-0.74)).toBe('neutral_day');
    expect(computeBuffTier(-0.75)).toBe('red_day');
    expect(computeBuffTier(-2.99)).toBe('red_day');
    expect(computeBuffTier(-3.0)).toBe('bear_crash');

    expect(computeVixRegime(14.99)).toBe('calm');
    expect(computeVixRegime(15.0)).toBe('normal');
    expect(computeVixRegime(20.0)).toBe('normal');
    expect(computeVixRegime(20.01)).toBe('elevated');
    expect(computeVixRegime(30.0)).toBe('elevated');
    expect(computeVixRegime(30.01)).toBe('panic');
  });

  it('detects 2026 NYSE holidays and computes session/fog flags accurately', () => {
    const holidays2026 = getNyseHolidays(2026);
    expect(holidays2026.has('2026-01-01')).toBe(true); // New Year's Day
    expect(holidays2026.has('2026-04-03')).toBe(true); // Good Friday
    expect(holidays2026.has('2026-07-03')).toBe(true); // Independence Day observed (Jul 4 is Sat)
    expect(holidays2026.has('2026-11-26')).toBe(true); // Thanksgiving
    expect(holidays2026.has('2026-12-25')).toBe(true); // Christmas
    expect(isNyseHoliday('2026-12-21')).toBe(false);

    // Christmas Day (Friday 2026-12-25 14:35 UTC = 09:35 ET)
    expect(determineSession(new Date('2026-12-25T14:35:00Z'), 'open')).toMatchObject({
      is_market_holiday: true,
      market_session: 'holiday_closed',
      fog_of_war_active: true,
    });

    // Good Friday (2026-04-03 18:00 UTC = 14:00 EDT)
    expect(determineSession(new Date('2026-04-03T18:00:00Z'), 'close')).toMatchObject({
      is_market_holiday: true,
      market_session: 'holiday_closed',
      fog_of_war_active: true,
    });

    // Thanksgiving (2026-11-26 17:45 UTC = 12:45 ET)
    expect(determineSession(new Date('2026-11-26T17:45:00Z'), 'midday')).toMatchObject({
      is_market_holiday: true,
      market_session: 'holiday_closed',
      fog_of_war_active: true,
    });

    // Monday 2026-12-21 Open & Midday
    expect(determineSession(new Date('2026-12-21T14:35:00Z'), 'open')).toMatchObject({
      is_market_holiday: false,
      market_session: 'open',
      fog_of_war_active: false,
    });
    expect(determineSession(new Date('2026-12-21T17:45:00Z'), 'midday')).toMatchObject({
      is_market_holiday: false,
      market_session: 'open',
      fog_of_war_active: false,
    });

    // Mon–Thu Close -> closed + Fog
    expect(determineSession(new Date('2026-12-21T21:15:00Z'), 'close')).toMatchObject({
      is_market_holiday: false,
      market_session: 'closed',
      fog_of_war_active: true,
    });

    // Friday Close (2026-12-18) -> weekend_closed + Fog
    expect(determineSession(new Date('2026-12-18T21:15:00Z'), 'close')).toMatchObject({
      is_market_holiday: false,
      market_session: 'weekend_closed',
      fog_of_war_active: true,
    });
  });

  it('runMarketSync writes valid schema v1.1.0 snapshot to config/market_state on full success', async () => {
    const seriesBySymbol: Record<string, number[]> = {
      AAPL: [330, 332, 334, 335, 337.76, 351.27], // +4.00% bull_surge
      MSFT: [440, 445, 448, 450, 452.15, 458.93], // +1.50% green_day
      GOOGL: [280, 281, 282, 282, 282.49, 282.77], // +0.10% neutral_day
      META: [720, 718, 715, 713, 712.46, 701.77], // -1.50% red_day
      NVDA: [150, 148, 146, 143, 141.22, 135.57], // -4.00% bear_crash
      '^VIX': [16, 17, 18, 19, 20.0, 22.5], // elevated
    };
    const mockFetch = vi.fn(async (url: string) => {
      const decoded = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
      const payload = makeYahooChartPayload(seriesBySymbol[decoded]);
      return { ok: true, status: 200, json: async () => payload };
    }) as unknown as typeof fetch;

    const fsMock = makeMockFirestore();
    const res = await runMarketSync({
      mode: 'close',
      source: 'firebase_scheduled_close',
      now: new Date('2026-12-21T21:15:00Z'),
      fetchFn: mockFetch,
      firestoreDb: fsMock.db,
    });

    expect(fsMock.docSpy).toHaveBeenCalledWith('config/market_state');
    expect(fsMock.setSpy).toHaveBeenCalledTimes(1);
    expect(res.fetchedCount).toBe(6);
    expect(res.warnings).toEqual([]);
    expect(res.snapshot.schema_version).toBe(SCHEMA_VERSION);
    expect(res.snapshot.stale_after_hours).toBe(STALE_AFTER_HOURS);
    expect(res.snapshot.market_session).toBe('closed');
    expect(res.snapshot.fog_of_war_active).toBe(true);
    expect(res.snapshot.vix.regime).toBe('elevated');
    expect(res.snapshot.tickers.appla.buff_tier).toBe('bull_surge');
    expect(res.snapshot.tickers.micro.buff_tier).toBe('green_day');
    expect(res.snapshot.tickers.alpha.buff_tier).toBe('neutral_day');
    expect(res.snapshot.tickers.metty.buff_tier).toBe('red_day');
    expect(res.snapshot.tickers.nivi.buff_tier).toBe('bear_crash');
    expect(() => validateMarketSnapshot(res.snapshot)).not.toThrow();
  });

  it('runMarketSync preserves prior snapshot on partial failure and falls back cleanly when no prior exists', async () => {
    const prior = {
      schema_version: '1.1.0',
      updated_at_iso: '2026-12-21T12:45:00-05:00',
      market_date: '2026-12-21',
      source: 'firebase_scheduled_midday',
      is_market_holiday: false,
      stale_after_hours: 78,
      vix: { close: 17.77, prev_close: 17.39, change_pct: 2.19, regime: 'normal' },
      tickers: {
        appla: { symbol: 'AAPL', close: 340, prev_close: 337, daily_change_pct: 0.89, trend_5d_pct: 2, buff_tier: 'green_day' },
        micro: { symbol: 'MSFT', close: 460, prev_close: 452, daily_change_pct: 1.77, trend_5d_pct: 4, buff_tier: 'green_day' },
        alpha: { symbol: 'GOOGL', close: 290, prev_close: 282, daily_change_pct: 2.84, trend_5d_pct: 5, buff_tier: 'green_day' },
        metty: { symbol: 'META', close: 720, prev_close: 712, daily_change_pct: 1.12, trend_5d_pct: 3, buff_tier: 'green_day' },
        nivi: { symbol: 'NVDA', close: 142, prev_close: 141, daily_change_pct: 0.71, trend_5d_pct: 6, buff_tier: 'neutral_day' },
      },
      fallback_defaults: { ...FALLBACK_DEFAULTS },
      market_session: 'open',
      fog_of_war_active: false,
    };

    const partialFetch = vi.fn(async (url: string) => {
      const decoded = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
      if (decoded === 'NVDA' || decoded === '^VIX') {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => makeYahooChartPayload([100, 102]) };
    }) as unknown as typeof fetch;

    // Case 1: With prior snapshot -> preserves prior NVDA and ^VIX
    const fsWithPrior = makeMockFirestore(prior);
    const res1 = await runMarketSync({
      mode: 'close',
      now: new Date('2026-12-21T21:15:00Z'),
      fetchFn: partialFetch,
      firestoreDb: fsWithPrior.db,
    });
    expect(res1.fetchedCount).toBe(4);
    expect(res1.warnings.length).toBe(2);
    expect(res1.snapshot.vix).toEqual(prior.vix);
    expect(res1.snapshot.tickers.nivi).toEqual(prior.tickers.nivi);
    expect(res1.snapshot.tickers.appla.close).toBe(102);
    expect(() => validateMarketSnapshot(res1.snapshot)).not.toThrow();

    // Case 2: No prior snapshot -> uses canonical FALLBACK_DEFAULTS
    const fsEmpty = makeMockFirestore(null);
    const res2 = await runMarketSync({
      mode: 'close',
      now: new Date('2026-12-21T21:15:00Z'),
      fetchFn: partialFetch,
      firestoreDb: fsEmpty.db,
    });
    expect(res2.fetchedCount).toBe(4);
    expect(res2.snapshot.vix.close).toBe(FALLBACK_DEFAULTS.vix_close);
    expect(res2.snapshot.vix.regime).toBe(FALLBACK_DEFAULTS.vix_regime);
    expect(res2.snapshot.tickers.nivi.buff_tier).toBe(FALLBACK_DEFAULTS.buff_tier);
    expect(res2.snapshot.tickers.nivi.daily_change_pct).toBe(0);
    expect(() => validateMarketSnapshot(res2.snapshot)).not.toThrow();
  });

  it('syncMarketNow validates mode and returns 400 on invalid mode without writing', () => {
    // Call handler directly with mocked req/res
    const statusSpy = vi.fn().mockReturnThis();
    const jsonSpy = vi.fn();
    const req = { body: { mode: 'bogus' }, query: {} } as unknown as Parameters<typeof syncMarketNow>[0];
    const res = { status: statusSpy, json: jsonSpy } as unknown as Parameters<typeof syncMarketNow>[1];

    syncMarketNow(req, res);
    expect(statusSpy).toHaveBeenCalledWith(400);
    expect(jsonSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false })
    );
  });

  it('recovers Tuesday prev_close via range=1d when Yahoo 15d chart has a null yesterday bar (Dec 23 NVDA bug)', async () => {
    const timestamps = [
      '2026-12-16T14:30:00Z',
      '2026-12-17T14:30:00Z',
      '2026-12-18T14:30:00Z',
      '2026-12-21T14:30:00Z',
      '2026-12-22T14:30:00Z',
      '2026-12-23T14:30:00Z',
    ].map((iso) => Math.floor(Date.parse(iso) / 1000));

    const calledUrls: string[] = [];
    const mockFetch = vi.fn(async (url: string) => {
      calledUrls.push(url);
      if (url.includes('range=15d')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: {
              result: [
                {
                  meta: {
                    range: '15d',
                    chartPreviousClose: 151.72,
                    regularMarketPrice: 135.47,
                    regularMarketChangePercent: 0.4,
                    regularMarketTime: timestamps[5],
                  },
                  timestamp: timestamps,
                  indicators: {
                    quote: [{ close: [123.28, 137.77, 141.22, 141.44, null, 135.47] }],
                  },
                },
              ],
            },
          }),
        };
      }
      if (url.includes('range=1d')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: {
              result: [
                {
                  meta: {
                    range: '1d',
                    chartPreviousClose: 134.93,
                  },
                  timestamp: [timestamps[5]],
                  indicators: { quote: [{ close: [135.47] }] },
                },
              ],
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }) as unknown as typeof fetch;

    const series = await fetchSymbolChartSeries('NVDA', mockFetch);
    expect(series.latestDate).toBe('2026-12-23');
    expect(series.closes).toEqual([123.28, 137.77, 141.22, 141.44, 134.93, 135.47]);
    expect(calledUrls.some((u) => u.includes('range=15d'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('range=1d'))).toBe(true);

    const fsMock = makeMockFirestore();
    const res = await runMarketSync({
      mode: 'midday',
      source: 'firebase_manual_sync',
      now: new Date('2026-12-23T15:30:00Z'),
      fetchFn: mockFetch,
      firestoreDb: fsMock.db,
    });
    expect(res.snapshot.tickers.nivi.close).toBe(135.47);
    expect(res.snapshot.tickers.nivi.prev_close).toBe(134.93);
    expect(res.snapshot.tickers.nivi.daily_change_pct).toBe(0.4);
    expect(res.snapshot.tickers.nivi.buff_tier).toBe('neutral_day');
  });

  it('uses meta.regularMarketPreviousClose or meta.previousClose directly without a range=1d call', async () => {
    const timestamps = [
      '2026-12-21T14:30:00Z',
      '2026-12-22T14:30:00Z',
      '2026-12-23T14:30:00Z',
    ].map((iso) => Math.floor(Date.parse(iso) / 1000));

    const mockFetch1 = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        chart: {
          result: [
            {
              meta: {
                range: '15d',
                chartPreviousClose: 151.72,
                regularMarketPreviousClose: 134.93,
                regularMarketPrice: 135.47,
                regularMarketTime: timestamps[2],
              },
              timestamp: timestamps,
              indicators: { quote: [{ close: [141.44, null, 135.47] }] },
            },
          ],
        },
      }),
    })) as unknown as typeof fetch;

    const series1 = await fetchSymbolChartSeries('NVDA', mockFetch1);
    expect(series1.closes).toEqual([141.44, 134.93, 135.47]);
    expect(mockFetch1).toHaveBeenCalledTimes(1);

    const mockFetch2 = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        chart: {
          result: [
            {
              meta: {
                range: '15d',
                chartPreviousClose: 151.72,
                previousClose: 134.93,
                regularMarketPrice: 135.47,
                regularMarketTime: timestamps[2],
              },
              timestamp: timestamps,
              indicators: { quote: [{ close: [141.44, null, 135.47] }] },
            },
          ],
        },
      }),
    })) as unknown as typeof fetch;

    const series2 = await fetchSymbolChartSeries('NVDA', mockFetch2);
    expect(series2.closes).toEqual([141.44, 134.93, 135.47]);
    expect(mockFetch2).toHaveBeenCalledTimes(1);
  });

  it('falls back to implied regularMarketPrice/(1+pct/100) when range=1d fails, never using 15d chartPreviousClose', async () => {
    const timestamps = [
      '2026-12-21T14:30:00Z',
      '2026-12-22T14:30:00Z',
      '2026-12-23T14:30:00Z',
    ].map((iso) => Math.floor(Date.parse(iso) / 1000));

    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('range=15d')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chart: {
              result: [
                {
                  meta: {
                    range: '15d',
                    chartPreviousClose: 151.72,
                    regularMarketPrice: 135.47,
                    regularMarketChangePercent: 0.4,
                    regularMarketTime: timestamps[2],
                  },
                  timestamp: timestamps,
                  indicators: { quote: [{ close: [141.44, null, 135.47] }] },
                },
              ],
            },
          }),
        };
      }
      return { ok: false, status: 503, json: async () => ({}) };
    }) as unknown as typeof fetch;

    const series = await fetchSymbolChartSeries('NVDA', mockFetch);
    expect(series.closes).toEqual([141.44, 134.93, 135.47]);
  });

  it('uses the second-to-last completed daily bar directly on contiguous 15d series and ignores chartPreviousClose', async () => {
    const timestamps = [
      '2026-12-18T14:30:00Z',
      '2026-12-21T14:30:00Z',
      '2026-12-22T14:30:00Z',
      '2026-12-23T14:30:00Z',
    ].map((iso) => Math.floor(Date.parse(iso) / 1000));

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        chart: {
          result: [
            {
              meta: {
                range: '15d',
                chartPreviousClose: 151.72,
                regularMarketPrice: 135.47,
                regularMarketChangePercent: 0.4,
                regularMarketTime: timestamps[3],
              },
              timestamp: timestamps,
              indicators: { quote: [{ close: [141.22, 141.44, 134.93, 135.47] }] },
            },
          ],
        },
      }),
    })) as unknown as typeof fetch;

    const series = await fetchSymbolChartSeries('NVDA', mockFetch);
    expect(series.closes).toEqual([141.22, 141.44, 134.93, 135.47]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
