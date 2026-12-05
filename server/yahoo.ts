/**
 * Dependency-free Yahoo Finance daily OHLCV fetcher.
 * OHLC are scaled by (adjclose / close) so prices are split- AND dividend-adjusted,
 * which makes backtests reflect total return.
 * Shared by api/ (Vercel), functions/ (Cloudflare Pages) and the Vite dev server.
 */

export interface Bars {
  symbol: string;
  name: string;
  currency: string;
  /** Days since 1970-01-01 UTC */
  d: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
}

// At least one letter or digit, so "." or ".." can never become a path segment upstream.
const SYMBOL_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9.\-^=]{1,15}$/;
export const isValidSymbol = (s: string) => SYMBOL_RE.test(s);
const sig = (x: number) => Number(x.toPrecision(6));

/** Yahoo answered, but has no such ticker. Cached briefly; never retried by the client. */
export class NotFoundError extends Error {}
/** Yahoo did not answer in time. */
export class TimeoutError extends Error {}

export const UPSTREAM_TIMEOUT_MS = 8000;

export async function fetchYahooBars(symbol: string, fromDay = 0): Promise<Bars> {
  if (!isValidSymbol(symbol)) throw new Error('Invalid symbol');
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?period1=${fromDay * 86400}&period2=9999999999&interval=1d&events=div%2Csplit&includeAdjustedClose=true`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; placebo/1.0)' }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch (e) {
    const n = (e as Error)?.name;
    if (n === 'TimeoutError' || n === 'AbortError') throw new TimeoutError('Upstream timeout');
    throw e;
  }
  if (res.status === 404) throw new NotFoundError('Symbol not found');
  if (!res.ok) throw new Error(`Upstream error ${res.status}`);
  const json = (await res.json()) as any;
  const r = json?.chart?.result?.[0];
  if (!r?.timestamp) throw new NotFoundError('Symbol not found');
  const q = r.indicators?.quote?.[0] ?? {};
  const adj: (number | null)[] = r.indicators?.adjclose?.[0]?.adjclose ?? q.close ?? [];
  const out: Bars = {
    symbol: String(r.meta?.symbol ?? symbol).toUpperCase(),
    name: r.meta?.longName ?? r.meta?.shortName ?? symbol,
    currency: r.meta?.currency ?? 'USD',
    d: [],
    o: [],
    h: [],
    l: [],
    c: [],
    v: [],
  };
  const off = r.meta?.gmtoffset ?? 0;
  for (let i = 0; i < r.timestamp.length; i++) {
    const vals = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], adj[i]];
    if (vals.some((x) => x == null || !Number.isFinite(x) || x <= 0)) continue;
    const [o, h, l, c, a] = vals as number[];
    const k = a / c;
    const day = Math.floor((r.timestamp[i] + off) / 86400);
    if (out.d.length && out.d[out.d.length - 1] === day) continue;
    out.d.push(day);
    out.o.push(sig(o * k));
    out.h.push(sig(Math.max(h, o, c) * k));
    out.l.push(sig(Math.min(l, o, c) * k));
    out.c.push(sig(a));
    out.v.push(Math.round(q.volume?.[i] ?? 0));
  }
  return out;
}

const OK_CACHE = 'public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400';
/** Unknown tickers and bad requests are cached too, so repeating them does not reach Yahoo again. */
const MISS_CACHE = 'public, max-age=600, s-maxage=600';

const reply = (body: unknown, status: number, cache: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    // Same-origin API: no Access-Control-Allow-Origin, so other sites cannot read it from a visitor's browser.
    headers: { 'content-type': 'application/json', 'cache-control': cache, 'x-content-type-options': 'nosniff', ...extra },
  });

/**
 * GET /api/bars?symbol=SPY. Each ticker has exactly one URL (and so one CDN cache entry):
 * any other spelling, such as lower case, padding or extra parameters, is redirected to it.
 */
export async function handleBarsRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const raw = url.searchParams.get('symbol') ?? '';
  const symbol = raw.trim().toUpperCase();
  if (!isValidSymbol(symbol)) return reply({ error: 'Provide a valid ?symbol=' }, 400, MISS_CACHE);
  const keys = [...url.searchParams.keys()];
  if (raw !== symbol || keys.length !== 1) {
    const canonical = new URL(`/api/bars?symbol=${encodeURIComponent(symbol)}`, url);
    return reply({ error: 'Moved', location: canonical.pathname + canonical.search }, 301, OK_CACHE, { location: canonical.pathname + canonical.search });
  }
  try {
    return reply(await fetchYahooBars(symbol), 200, OK_CACHE);
  } catch (e) {
    if (e instanceof NotFoundError) return reply({ error: `No daily prices found for ${symbol}` }, 404, MISS_CACHE);
    if (e instanceof TimeoutError) return reply({ error: 'The upstream data source did not answer in time' }, 504, 'no-store');
    return reply({ error: 'The upstream data source returned an error' }, 502, 'public, max-age=60, s-maxage=60');
  }
}
