import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleBarsRequest, isValidSymbol } from './yahoo';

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
