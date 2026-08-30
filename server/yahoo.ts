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

const SYMBOL_RE = /^[A-Za-z0-9.\-^=]{1,15}$/;
export const isValidSymbol = (s: string) => SYMBOL_RE.test(s);
const sig = (x: number) => Number(x.toPrecision(6));

export async function fetchYahooBars(symbol: string, fromDay = 0): Promise<Bars> {
  if (!isValidSymbol(symbol)) throw new Error('Invalid symbol');
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?period1=${fromDay * 86400}&period2=9999999999&interval=1d&events=div%2Csplit&includeAdjustedClose=true`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; placebo/1.0)' } });
  if (!res.ok) throw new Error(`Upstream error ${res.status}`);
  const json = (await res.json()) as any;
  const r = json?.chart?.result?.[0];
  if (!r?.timestamp) throw new Error('Symbol not found');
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

export async function handleBarsRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') ?? '').trim();
  const headers = {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'cache-control': 'public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400',
  };
  if (!isValidSymbol(symbol)) return new Response(JSON.stringify({ error: 'Provide a valid ?symbol=' }), { status: 400, headers });
  try {
    return new Response(JSON.stringify(await fetchYahooBars(symbol)), { status: 200, headers });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 502, headers: { ...headers, 'cache-control': 'no-store' } });
  }
}
