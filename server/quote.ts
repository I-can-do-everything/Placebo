/**
 * GET /api/quote?symbol=SPY (or &interval=1h): the latest price of one ticker and its recent bars,
 * for the live signal monitor. Shared by api/ (Vercel), functions/ (Cloudflare Pages) and the Vite
 * dev server.
 *
 * The price comes from Yahoo Finance's chart endpoint, which is free, needs no key and is delayed by
 * an amount that depends on the exchange. When the deployment sets FINNHUB_API_KEY, US stocks and
 * ETFs take their last trade from Finnhub's free quote endpoint instead, which the provider labels
 * real-time. Without the key, or when Finnhub fails, refuses or does not know the ticker, the answer
 * comes from Yahoo alone and says so. The key never leaves the server.
 *
 * The recent bars (about a month of days, or five days of hours) let the page bring an older
 * history up to date: the bundled snapshot and the 12-hour cache of /api/bars can lag by a day or
 * more, and the last bar of a session in progress changes with every trade.
 */
import { getChart, isValidSymbol, localOffset, MISS_CACHE, NotFoundError, parseChart, reply, TimeoutError, type Bars } from './yahoo.js';

export interface Quote {
  symbol: string;
  name: string;
  currency: string;
  /** The last trade price. */
  price: number;
  /** Unix seconds of that trade. */
  time: number;
  previousClose: number | null;
  /** Yahoo's instrument type: EQUITY, ETF, INDEX, CURRENCY, FUTURE, CRYPTOCURRENCY and so on. */
  instrumentType: string;
  /** IANA time zone of the exchange, such as America/New_York. */
  timeZone: string;
  /** Seconds to add to UTC for the exchange's wall-clock time, at the time of the answer. */
  utcOffset: number;
  /** The regular session of the latest or upcoming trading day, in Unix seconds. */
  session: { start: number; end: number } | null;
  /** Where the price came from, and whether that provider calls it delayed or real-time. */
  source: 'yahoo' | 'finnhub';
  delay: 'delayed' | 'realtime';
  /** Whether this deployment has a real-time provider key at all. */
  realtimeConfigured: boolean;
  /** Unix seconds when the server built this answer, so the page can show how old a cached copy is. */
  served: number;
  /** Recent bars in the same form as /api/bars; the last one may still be forming. */
  recent: Bars;
}

export interface QuoteEnv {
  /** Finnhub API key (free tier). Optional; read from FINNHUB_API_KEY by the adapters. */
  finnhubKey?: string;
}

/** Seconds to wait for Finnhub before answering from Yahoo alone. */
const FINNHUB_TIMEOUT_MS = 3000;
/** Plain US tickers, the only ones Finnhub's free quote covers: AAPL, BRK-B. */
const FINNHUB_RE = /^[A-Z]{1,5}(-[A-Z])?$/;

interface FinnhubQuote {
  c: number;
  h: number;
  l: number;
  o: number;
  pc: number;
  t: number;
}

/** Finnhub's quote, or null when it is unavailable for any reason (no key, error, unknown ticker). */
export async function fetchFinnhubQuote(symbol: string, key: string | undefined): Promise<FinnhubQuote | null> {
  if (!key || !FINNHUB_RE.test(symbol)) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol.replace('-', '.'))}`, {
      headers: { 'X-Finnhub-Token': key },
      signal: AbortSignal.timeout(FINNHUB_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const q = (await res.json()) as Partial<FinnhubQuote>;
    // Finnhub answers an unknown ticker with zeros rather than an error.
    if (!(typeof q.c === 'number' && q.c > 0 && typeof q.t === 'number' && q.t > 0)) return null;
    return { c: q.c, h: Number(q.h) || 0, l: Number(q.l) || 0, o: Number(q.o) || 0, pc: Number(q.pc) || 0, t: q.t };
  } catch {
    return null;
  }
}

export async function fetchQuote(symbol: string, interval: '1d' | '1h', env: QuoteEnv = {}, now = Date.now() / 1000): Promise<Quote> {
  const range = interval === '1h' ? 'range=5d&interval=1h' : 'range=1mo&interval=1d';
  const [json, fh] = await Promise.all([getChart(symbol, range), fetchFinnhubQuote(symbol, env.finnhubKey)]);
  const recent = parseChart(json, symbol, interval);
  if (recent.d.length === 0) throw new NotFoundError('Symbol not found');
  const meta = json.chart.result[0].meta ?? {};
  const instrumentType = String(meta.instrumentType ?? '');
  const timeZone = String(meta.exchangeTimezoneName ?? 'UTC');
  const offsetAt = localOffset(timeZone, meta.gmtoffset ?? 0);
  const reg = meta.currentTradingPeriod?.regular;
  const session = Number.isFinite(reg?.start) && Number.isFinite(reg?.end) ? { start: +reg.start, end: +reg.end } : null;
  const last = recent.d.length - 1;
  let price = Number.isFinite(meta.regularMarketPrice) ? +meta.regularMarketPrice : recent.c[last];
  let time = Number.isFinite(meta.regularMarketTime) ? +meta.regularMarketTime : Math.round(now);
  let source: Quote['source'] = 'yahoo';
  // Finnhub only for US stocks and funds, and only when its trade is at least as new as Yahoo's.
  const usListed = timeZone === 'America/New_York' && (instrumentType === 'EQUITY' || instrumentType === 'ETF');
  if (fh && usListed && fh.t >= time) {
    price = fh.c;
    time = fh.t;
    source = 'finnhub';
    // Fold the newer trade into the last bar when it belongs to it.
    const local = (time + offsetAt(time)) / 86400;
    const inLast = interval === '1h' ? local >= recent.d[last] && local < recent.d[last] + 1 / 24 : Math.floor(local) === recent.d[last];
    if (inLast) {
      recent.c[last] = price;
      recent.h[last] = Math.max(recent.h[last], price);
      recent.l[last] = Math.min(recent.l[last], price);
    }
  }
  return {
    symbol: recent.symbol,
    name: recent.name,
    currency: recent.currency,
    price,
    time,
    previousClose: previousClose(recent),
    instrumentType,
    timeZone,
    utcOffset: offsetAt(now),
    session,
    source,
    delay: source === 'finnhub' ? 'realtime' : 'delayed',
    realtimeConfigured: !!env.finnhubKey,
    served: Math.round(now),
    recent,
  };
}

/** The close of the last bar before the latest bar's day: yesterday's close, for today's change. */
function previousClose(b: Bars): number | null {
  const day = Math.floor(b.d[b.d.length - 1]);
  for (let i = b.d.length - 2; i >= 0; i--) if (Math.floor(b.d[i]) < day) return b.c[i];
  return null;
}

/** Markets Yahoo lists as trading around the clock. */
export const alwaysOpen = (instrumentType: string) => instrumentType === 'CRYPTOCURRENCY';

/**
 * How long an answer may be reused. While the market trades: 30 seconds at the edge (15 with a
 * real-time provider), so one visitor or a thousand cost Yahoo the same two requests a minute per
 * ticker. Before the open: until the open, at most 10 minutes. After the close: 10 minutes.
 */
export function quoteCacheControl(q: Pick<Quote, 'session' | 'instrumentType' | 'source'>, now = Date.now() / 1000): string {
  const s = q.session;
  const open = alwaysOpen(q.instrumentType) || (s != null && now >= s.start && now < s.end);
  if (open) return q.source === 'finnhub' ? 'public, max-age=10, s-maxage=15, stale-while-revalidate=15' : 'public, max-age=15, s-maxage=30, stale-while-revalidate=30';
  const ttl = s && now < s.start ? Math.max(30, Math.min(600, Math.floor(s.start - now))) : 600;
  return `public, max-age=${Math.min(ttl, 300)}, s-maxage=${ttl}`;
}

/**
 * GET /api/quote?symbol=SPY, or &interval=1h for hourly bars. Like /api/bars, every request has one
 * canonical URL (and so one CDN cache entry); other spellings are redirected to it. Weekly and
 * monthly bars use the daily answer.
 */
export async function handleQuoteRequest(request: Request, env: QuoteEnv = {}): Promise<Response> {
  const url = new URL(request.url);
  const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
  if (!isValidSymbol(symbol)) return reply({ error: 'Provide a valid ?symbol=' }, 400, MISS_CACHE);
  const interval = (url.searchParams.get('interval') ?? '1d').trim().toLowerCase();
  if (interval !== '1d' && interval !== '1h') return reply({ error: 'interval must be 1d or 1h' }, 400, MISS_CACHE);
  const query = `?symbol=${encodeURIComponent(symbol)}${interval === '1d' ? '' : `&interval=${interval}`}`;
  if (url.search !== query) {
    const to = `${url.pathname}${query}`;
    return reply({ error: 'Moved', location: to }, 301, 'public, max-age=3600, s-maxage=43200', { location: to });
  }
  try {
    const q = await fetchQuote(symbol, interval, env);
    return reply(q, 200, quoteCacheControl(q));
  } catch (e) {
    if (e instanceof NotFoundError) return reply({ error: `No prices found for ${symbol}` }, 404, MISS_CACHE);
    if (e instanceof TimeoutError) return reply({ error: 'The upstream data source did not answer in time' }, 504, 'no-store');
    return reply({ error: 'The upstream data source returned an error' }, 502, 'public, max-age=30, s-maxage=30');
  }
}
