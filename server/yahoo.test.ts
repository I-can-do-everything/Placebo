import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleBarsRequest, isValidSymbol } from './yahoo.js';

const chart = (symbol: string) => ({
  chart: {
    result: [
      {
        meta: { symbol, longName: `${symbol} Inc.`, currency: 'USD', gmtoffset: 0 },
        timestamp: [86400 * 20000, 86400 * 20001],
        indicators: { quote: [{ open: [10, 11], high: [12, 12], low: [9, 10], close: [11, 11.5], volume: [100, 200] }], adjclose: [{ adjclose: [11, 11.5] }] },
      },
    ],
  },
});

function mockUpstream(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
}

afterEach(() => vi.unstubAllGlobals());

describe('/api/bars handler', () => {
  it('serves a canonical request without CORS and with a CDN cache lifetime', async () => {
    const f = mockUpstream(async () => new Response(JSON.stringify(chart('SPY')), { status: 200 }));
    const res = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=SPY'));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=\d+/);
    expect((await res.json()).c).toEqual([11, 11.5]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(['symbol=spy', 'symbol=%20SPY', 'symbol=SPY&cb=1', 'cb=2&symbol=SPY', 'symbol=SPY&symbol=QQQ'])('redirects %s to the one canonical URL without calling Yahoo', async (q) => {
    const f = mockUpstream(async () => new Response('{}'));
    const res = await handleBarsRequest(new Request(`https://x.test/api/bars?${q}`));
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/api/bars?symbol=SPY');
    expect(f).not.toHaveBeenCalled();
  });

  it('caches unknown tickers for a while and hides upstream details', async () => {
    mockUpstream(async () => new Response('{"chart":{"error":"Not Found"}}', { status: 404 }));
    const res = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=ZQX123'));
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=600/);
    const body = await res.json();
    expect(body.error).not.toMatch(/upstream error \d/i);
  });

  it('returns a generic 502 for upstream failures and 504 with no-store for timeouts', async () => {
    mockUpstream(async () => new Response('boom', { status: 500 }));
    const bad = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=SPY'));
    expect(bad.status).toBe(502);
    expect((await bad.json()).error).toBe('The upstream data source returned an error');

    mockUpstream(async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });
    const slow = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=SPY'));
    expect(slow.status).toBe(504);
    expect(slow.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects symbols that are only dots or that contain path characters', async () => {
    const f = mockUpstream(async () => new Response('{}'));
    for (const s of ['..', '.', '', 'A/B', '../x']) {
      expect(isValidSymbol(s)).toBe(false);
      const res = await handleBarsRequest(new Request(`https://x.test/api/bars?symbol=${encodeURIComponent(s)}`));
      expect(res.status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
    expect(isValidSymbol('BRK-B')).toBe(true);
    expect(isValidSymbol('^GSPC')).toBe(true);
    expect(isValidSymbol('EURUSD=X')).toBe(true);
  });
});

describe('/api/bars hourly bars', () => {
  const hourly = {
    chart: {
      result: [
        {
          meta: { symbol: 'SPY', longName: 'SPY', currency: 'USD', gmtoffset: -18000 },
          // 2026-12-04 14:30 and 15:30 UTC, which are 09:30 and 10:30 in New York
          timestamp: [1796394600, 1796398200],
          indicators: { quote: [{ open: [10, 11], high: [12, 12], low: [9, 10], close: [11, 11.5], volume: [100, 200] }] },
        },
      ],
    },
  };

  it('asks Yahoo for hourly bars inside its two-year window and keeps local wall-clock times', async () => {
    const f = mockUpstream(async () => new Response(JSON.stringify(hourly), { status: 200 }));
    const res = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=SPY&interval=1h'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=1800/);
    const body = await res.json();
    expect(body.interval).toBe('1h');
    expect(body.c).toEqual([11, 11.5]);
    const iso = (d: number) => new Date(Math.round(d * 1440) * 60000).toISOString().slice(0, 16);
    expect(body.d.map(iso)).toEqual(['2026-12-04T09:30', '2026-12-04T10:30']);
    const asked = new URL(String(f.mock.calls[0][0]));
    expect(asked.searchParams.get('interval')).toBe('1h');
    expect(Date.now() / 1000 - +asked.searchParams.get('period1')!).toBeLessThan(730 * 86400);
  });

  it.each([
    ['symbol=SPY&interval=1d', '/api/bars?symbol=SPY'],
    ['symbol=spy&interval=1H', '/api/bars?symbol=SPY&interval=1h'],
    ['interval=1h&symbol=SPY', '/api/bars?symbol=SPY&interval=1h'],
  ])('redirects %s to %s', async (q, to) => {
    const f = mockUpstream(async () => new Response('{}'));
    const res = await handleBarsRequest(new Request(`https://x.test/api/bars?${q}`));
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(to);
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects bar sizes the proxy does not serve', async () => {
    const f = mockUpstream(async () => new Response('{}'));
    for (const i of ['1m', '5d', 'weekly', '']) {
      const res = await handleBarsRequest(new Request(`https://x.test/api/bars?symbol=SPY&interval=${i}`));
      expect(res.status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
  });
});

describe('hourly series from Yahoo', () => {
  it('drops the live quote Yahoo appends off the hourly grid', async () => {
    const ts = [1796394600, 1796398200, 1796401800, 1796403600]; // 09:30, 10:30, 11:30, then a 12:00 quote
    const body = {
      chart: {
        result: [
          {
            meta: { symbol: 'SPY', gmtoffset: -18000 },
            timestamp: ts,
            indicators: { quote: [{ open: [1, 1, 1, 1], high: [2, 2, 2, 2], low: [0.5, 0.5, 0.5, 0.5], close: [1.5, 1.5, 1.5, 1.6], volume: [1, 1, 1, 1] }] },
          },
        ],
      },
    };
    mockUpstream(async () => new Response(JSON.stringify(body), { status: 200 }));
    const res = await handleBarsRequest(new Request('https://x.test/api/bars?symbol=SPY&interval=1h'));
    expect((await res.json()).d).toHaveLength(3);
  });
});

describe('exchange local time', () => {
  it('follows daylight saving time instead of the offset on the day of the request', async () => {
    const { localOffset } = await import('./yahoo.js');
    const ny = localOffset('America/New_York', -18000);
    expect(ny(Date.UTC(2026, 6, 1, 13, 30) / 1000)).toBe(-4 * 3600);
    expect(ny(Date.UTC(2026, 11, 1, 14, 30) / 1000)).toBe(-5 * 3600);
    expect(localOffset('Not/AZone', 3600)(0)).toBe(3600);
    expect(localOffset(undefined, -7200)(0)).toBe(-7200);
  });
});
