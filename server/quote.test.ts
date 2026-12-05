import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleQuoteRequest, quoteCacheControl } from './quote.js';
import { onRequestGet } from '../functions/api/quote.js';

// Friday 2026-12-04: the regular session runs 14:30 to 21:00 UTC (09:30 to 16:00 in New York).
const OPEN = 1796394600;
const CLOSE = 1796418000;

const chart = (symbol: string, instrumentType = 'ETF', tz = 'America/New_York') => ({
  chart: {
    result: [
      {
        meta: {
          symbol,
          longName: `${symbol} fund`,
          currency: 'USD',
          instrumentType,
          exchangeTimezoneName: tz,
          gmtoffset: -18000,
          regularMarketPrice: 101.5,
          regularMarketTime: OPEN + 3600,
          currentTradingPeriod: { regular: { start: OPEN, end: CLOSE } },
        },
        timestamp: [OPEN - 86400, OPEN],
        indicators: { quote: [{ open: [99, 100], high: [100, 102], low: [98, 99.5], close: [100, 101.5], volume: [1000, 400] }], adjclose: [{ adjclose: [100, 101.5] }] },
      },
    ],
  },
});

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
}
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });

afterEach(() => vi.unstubAllGlobals());

describe('/api/quote', () => {
  it('answers from Yahoo alone without a key, labelled as delayed', async () => {
    const f = mockFetch(async () => json(chart('SPY')));
    const res = await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=SPY'));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const q = await res.json();
    expect(q).toMatchObject({ symbol: 'SPY', price: 101.5, source: 'yahoo', delay: 'delayed', realtimeConfigured: false, previousClose: 100, session: { start: OPEN, end: CLOSE } });
    expect(q.recent.c).toEqual([100, 101.5]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toContain('range=1mo&interval=1d');
  });

  it('takes the last trade from Finnhub when a key is set, without exposing the key', async () => {
    const f = mockFetch(async (url) =>
      url.startsWith('https://finnhub.io/') ? json({ c: 102.25, h: 102.5, l: 99.5, o: 100, pc: 100, t: OPEN + 3700 }) : json(chart('BRK-B', 'EQUITY')),
    );
    const res = await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=BRK-B'), { finnhubKey: 'secret-key' });
    const text = await res.text();
    expect(text).not.toContain('secret-key');
    const q = JSON.parse(text);
    expect(q).toMatchObject({ price: 102.25, time: OPEN + 3700, source: 'finnhub', delay: 'realtime', realtimeConfigured: true });
    // The newer trade is folded into today's bar.
    expect(q.recent.c[1]).toBe(102.25);
    expect(q.recent.h[1]).toBe(102.25);
    const call = f.mock.calls.find((c) => String(c[0]).startsWith('https://finnhub.io/'))!;
    expect(String(call[0])).toBe('https://finnhub.io/api/v1/quote?symbol=BRK.B');
    expect(String(call[0])).not.toContain('secret-key');
    expect((call[1]?.headers as Record<string, string>)['X-Finnhub-Token']).toBe('secret-key');
    expect(res.headers.get('cache-control')).toMatch(/s-maxage=\d+/);
  });

  it.each([
    ['an error', async () => new Response('nope', { status: 429 })],
    ['zeros for an unknown ticker', async () => json({ c: 0, h: 0, l: 0, o: 0, pc: 0, t: 0 })],
    ['a network failure', async () => Promise.reject(new TypeError('fetch failed'))],
  ])('falls back to Yahoo when Finnhub returns %s', async (_name, finnhub) => {
    mockFetch(async (url) => (url.startsWith('https://finnhub.io/') ? finnhub() : json(chart('SPY'))));
    const q = await (await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=SPY'), { finnhubKey: 'k' })).json();
    expect(q).toMatchObject({ price: 101.5, source: 'yahoo', delay: 'delayed', realtimeConfigured: true });
  });

  it('never asks Finnhub about crypto, indexes or foreign listings', async () => {
    for (const [sym, type, tz] of [
      ['BTC-USD', 'CRYPTOCURRENCY', 'UTC'],
      ['^GSPC', 'INDEX', 'America/New_York'],
      ['SHOP.TO', 'EQUITY', 'America/Toronto'],
    ]) {
      const f = mockFetch(async () => json(chart(sym, type, tz)));
      const q = await (await handleQuoteRequest(new Request(`https://x.test/api/quote?symbol=${encodeURIComponent(sym)}`), { finnhubKey: 'k' })).json();
      expect(q.source).toBe('yahoo');
      expect(f.mock.calls.every((c) => !String(c[0]).includes('finnhub'))).toBe(true);
    }
  });

  it.each([
    ['symbol=spy', '/api/quote?symbol=SPY'],
    ['symbol=SPY&interval=1d', '/api/quote?symbol=SPY'],
    ['interval=1H&symbol=SPY', '/api/quote?symbol=SPY&interval=1h'],
    ['symbol=SPY&cb=1', '/api/quote?symbol=SPY'],
  ])('redirects %s to the canonical %s without calling upstream', async (q, to) => {
    const f = mockFetch(async () => json({}));
    const res = await handleQuoteRequest(new Request(`https://x.test/api/quote?${q}`));
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(to);
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects bad symbols and bar sizes, and hides upstream details', async () => {
    const f = mockFetch(async () => new Response('boom', { status: 500 }));
    expect((await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=..'))).status).toBe(400);
    expect((await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=SPY&interval=1wk'))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    const bad = await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=SPY'));
    expect(bad.status).toBe(502);
    expect((await bad.json()).error).toBe('The upstream data source returned an error');
  });

  it('asks for five days of hourly bars for hourly rules', async () => {
    const f = mockFetch(async () => json(chart('SPY')));
    await handleQuoteRequest(new Request('https://x.test/api/quote?symbol=SPY&interval=1h'));
    expect(String(f.mock.calls[0][0])).toContain('range=5d&interval=1h');
  });
});

describe('quote cache lifetimes', () => {
  const q = { session: { start: OPEN, end: CLOSE }, instrumentType: 'ETF', source: 'yahoo' as const };
  it('keeps answers for seconds while the market trades and minutes when it is shut', () => {
    expect(quoteCacheControl(q, OPEN + 60)).toMatch(/s-maxage=30\b/);
    expect(quoteCacheControl({ ...q, source: 'finnhub' }, OPEN + 60)).toMatch(/s-maxage=15\b/);
    expect(quoteCacheControl(q, CLOSE + 60)).toMatch(/s-maxage=600\b/);
    // Two minutes before the open, an answer is not kept past the open.
    expect(quoteCacheControl(q, OPEN - 120)).toMatch(/s-maxage=120\b/);
    // Crypto trades around the clock.
    expect(quoteCacheControl({ ...q, instrumentType: 'CRYPTOCURRENCY' }, CLOSE + 7200)).toMatch(/s-maxage=30\b/);
  });
});

describe('Cloudflare /api/quote', () => {
  it('reads the key from the Pages env and stores answers in the edge cache', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => void store.set(r.url, res) },
    });
    const f = mockFetch(async (url) => (url.startsWith('https://finnhub.io/') ? json({ c: 1, h: 1, l: 1, o: 1, pc: 1, t: 2e9 }) : json(chart('SPY'))));
    const pending: Promise<unknown>[] = [];
    const ctx = () => ({ request: new Request('https://x.test/api/quote?symbol=SPY'), env: { FINNHUB_API_KEY: 'k' }, waitUntil: (p: Promise<unknown>) => void pending.push(p) });
    const first = await (await onRequestGet(ctx())).json();
    expect(first.realtimeConfigured).toBe(true);
    await Promise.all(pending);
    await onRequestGet(ctx());
    expect(f).toHaveBeenCalledTimes(2); // Yahoo and Finnhub once each; the repeat came from the cache
  });
});
