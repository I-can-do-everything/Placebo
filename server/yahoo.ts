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
  /** Days since 1970-01-01 in the exchange's local time; fractional for intraday bars. */
  d: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  /** Bar size: "1d" (the default when absent) or "1h". */
  interval?: string;
}

/**
 * Bar sizes the proxy fetches. Weekly and monthly bars are built in the browser from daily ones,
 * so they share the daily cache and the bundled snapshots. Yahoo keeps about two years of
 * hourly bars (730 days) and does not adjust them for dividends.
 */
export const LIVE_INTERVALS = ['1d', '1h'] as const;
export type LiveInterval = (typeof LIVE_INTERVALS)[number];
export const isLiveInterval = (x: string): x is LiveInterval => (LIVE_INTERVALS as readonly string[]).includes(x);
/** Yahoo serves hourly bars for the last 730 days only; ask for a little less to stay inside it. */
const HOURLY_DAYS = 729;

// At least one letter or digit, so "." or ".." can never become a path segment upstream.
const SYMBOL_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9.\-^=]{1,15}$/;
export const isValidSymbol = (s: string) => SYMBOL_RE.test(s);
const sig = (x: number) => Number(x.toPrecision(6));

/** Yahoo answered, but has no such ticker. Cached briefly; never retried by the client. */
export class NotFoundError extends Error {}
/** Yahoo did not answer in time. */
export class TimeoutError extends Error {}

export const UPSTREAM_TIMEOUT_MS = 8000;

/**
 * Seconds to add to a Unix time to get the exchange's wall-clock time. Yahoo's meta.gmtoffset is
 * the offset on the day of the request, so applying it to every bar put summer bars an hour off
 * (a 09:30 New York open read 08:30 in December). The exchange's time zone gives the offset
 * that applied to each bar. Falls back to gmtoffset where the zone is unknown.
 */
export function localOffset(timeZone: string | undefined, fallback: number): (ts: number) => number {
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    if (timeZone) fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  } catch {
    fmt = null;
  }
  if (!fmt) return () => fallback;
  const f = fmt;
  const memo = new Map<number, number>();
  return (ts: number) => {
    const key = Math.floor(ts / 1800);
    let off = memo.get(key);
    if (off == null) {
      const t = key * 1800;
      const p: Record<string, number> = {};
      for (const x of f.formatToParts(new Date(t * 1000))) if (x.type !== 'literal') p[x.type] = +x.value;
      off = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) / 1000 - t;
      memo.set(key, off);
    }
    return off;
  };
}

export async function fetchYahooBars(symbol: string, fromDay = 0, interval: LiveInterval = '1d'): Promise<Bars> {
  if (!isValidSymbol(symbol)) throw new Error('Invalid symbol');
  const hourly = interval === '1h';
  const from = hourly ? Math.max(fromDay, Math.floor(Date.now() / 86_400_000) - HOURLY_DAYS) : fromDay;
  return parseChart(await getChart(symbol, `period1=${from * 86400}&period2=9999999999&interval=${interval}`), symbol, interval);
}

/**
 * One call to Yahoo's chart endpoint, with the timeout and errors the handlers expect. `query`
 * holds the range and bar size, such as "range=1mo&interval=1d".
 */
export async function getChart(symbol: string, query: string): Promise<any> {
  if (!isValidSymbol(symbol)) throw new Error('Invalid symbol');
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${query}&events=div%2Csplit&includeAdjustedClose=true`;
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
  if (!json?.chart?.result?.[0]?.timestamp) throw new NotFoundError('Symbol not found');
  return json;
}

/** Turns a chart answer into bars in the exchange's local time, adjusted as described at the top. */
export function parseChart(json: any, symbol: string, interval: LiveInterval): Bars {
  const hourly = interval === '1h';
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
    ...(hourly ? { interval } : {}),
  };
  const offset = localOffset(r.meta?.exchangeTimezoneName, r.meta?.gmtoffset ?? 0);
  for (let i = 0; i < r.timestamp.length; i++) {
    // Intraday bars have no adjusted close; their prices are used as Yahoo gives them.
    const vals = [q.open?.[i], q.high?.[i], q.low?.[i], q.close?.[i], hourly ? q.close?.[i] : adj[i]];
    if (vals.some((x) => x == null || !Number.isFinite(x) || x <= 0)) continue;
    const [o, h, l, c, a] = vals as number[];
    const k = a / c;
    // Local wall-clock time, so a 09:30 New York bar reads 09:30 wherever the page is opened.
    // Hourly times keep whole minutes; daily bars keep the day only.
    const ts = r.timestamp[i] + offset(r.timestamp[i]);
    const day = hourly ? Math.round(ts / 60) / 1440 : Math.floor(ts / 86400);
    if (out.d.length && out.d[out.d.length - 1] === day) continue;
    out.d.push(day);
    out.o.push(sig(o * k));
    out.h.push(sig(Math.max(h, o, c) * k));
    out.l.push(sig(Math.min(l, o, c) * k));
    out.c.push(sig(a));
    out.v.push(Math.round(q.volume?.[i] ?? 0));
  }
  // Yahoo appends the latest quote to intraday series at its own time (16:00, or the minute of the
  // request), off the hourly grid. It is not a bar, so it is dropped.
  const n = out.d.length;
  if (hourly && n > 2 && Math.round(out.d[n - 1] * 1440) % 60 !== Math.round(out.d[n - 2] * 1440) % 60)
    for (const k of ['d', 'o', 'h', 'l', 'c', 'v'] as const) out[k].pop();
  return out;
}

const OK_CACHE = 'public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400';
/** Hourly bars change through the trading day, so they are kept for less time. */
const OK_CACHE_HOURLY = 'public, max-age=900, s-maxage=1800, stale-while-revalidate=3600';
/** Unknown tickers and bad requests are cached too, so repeating them does not reach Yahoo again. */
export const MISS_CACHE = 'public, max-age=600, s-maxage=600';

export const reply = (body: unknown, status: number, cache: string, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    // Same-origin API: no Access-Control-Allow-Origin, so other sites cannot read it from a visitor's browser.
    headers: { 'content-type': 'application/json', 'cache-control': cache, 'x-content-type-options': 'nosniff', ...extra },
  });

/**
 * GET /api/bars?symbol=SPY for daily bars, /api/bars?symbol=SPY&interval=1h for hourly ones.
 * Each request has exactly one URL (and so one CDN cache entry): any other spelling, such as
 * lower case, padding, interval=1d or extra parameters, is redirected to it.
 */
export async function handleBarsRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const raw = url.searchParams.get('symbol') ?? '';
  const symbol = raw.trim().toUpperCase();
  if (!isValidSymbol(symbol)) return reply({ error: 'Provide a valid ?symbol=' }, 400, MISS_CACHE);
  const rawInterval = url.searchParams.get('interval');
  const interval = (rawInterval ?? '1d').trim().toLowerCase();
  if (!isLiveInterval(interval)) return reply({ error: 'interval must be 1d or 1h' }, 400, MISS_CACHE);
  const query = `?symbol=${encodeURIComponent(symbol)}${interval === '1d' ? '' : `&interval=${interval}`}`;
  if (url.search !== query) {
    const to = `${url.pathname}${query}`;
    return reply({ error: 'Moved', location: to }, 301, OK_CACHE, { location: to });
  }
  try {
    return reply(await fetchYahooBars(symbol, 0, interval), 200, interval === '1h' ? OK_CACHE_HOURLY : OK_CACHE);
  } catch (e) {
    if (e instanceof NotFoundError) return reply({ error: `No ${interval === '1h' ? 'hourly' : 'daily'} prices found for ${symbol}` }, 404, MISS_CACHE);
    if (e instanceof TimeoutError) return reply({ error: 'The upstream data source did not answer in time' }, 504, 'no-store');
    return reply({ error: 'The upstream data source returned an error' }, 502, 'public, max-age=60, s-maxage=60');
  }
}
