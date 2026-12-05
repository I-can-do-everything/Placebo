import type { Bars } from '../core/engine';
import { isIntraday, resample, unitOf, type Interval } from '../core/timeframe';
import { displaySymbol, isUploadSymbol } from './share';

export interface AssetInfo {
  s: string;
  n: string;
  k: string;
  from: number;
  to: number;
  bars: number;
}

export interface SymbolBars extends Bars {
  symbol: string;
  name: string;
  /** Set for files the user uploaded: their prices are used exactly as given. */
  uploaded?: { fileName: string };
}

/** How long a data request may take before we give up and say so. */
export const LOAD_TIMEOUT_MS = 15_000;
/** Largest CSV we try to read. Daily data for a century is well under 10 MB. */
export const MAX_CSV_BYTES = 50 * 1024 * 1024;

/** A load failure with a sentence fit for the page and a hint whether retrying can help. */
export class LoadError extends Error {
  constructor(
    message: string,
    public retry: boolean,
  ) {
    super(message);
  }
}

let indexPromise: Promise<{ updated: string; assets: AssetInfo[] }> | null = null;
const cache = new Map<string, Promise<SymbolBars>>();

export function loadIndex() {
  indexPromise ??= fetch('/data/index.json').then((r) => {
    if (!r.ok) throw new Error('Failed to load data index');
    return r.json();
  });
  indexPromise.catch(() => (indexPromise = null));
  return indexPromise;
}

/** Uploads live under their own "@NAME" key, so they can never replace a bundled or live ticker. */
export function registerUpload(key: string, b: SymbolBars) {
  cache.set(key, Promise.resolve(b));
  for (const k of [...cache.keys()]) if (k.startsWith(`${key}|`)) cache.delete(k);
}

export const isJson = (r: Response) => (r.headers.get('content-type') ?? '').includes('json');

/**
 * Whether a non-JSON answer from /api/* means this copy has no serverless functions at all. A host
 * serving plain files answers with its page fallback (200) or a not-found page (404). Any other
 * status, such as a rate limit (429) or a function timeout or gateway error (5xx), is the platform's
 * own error page in front of a function that does exist, so it is worth trying again.
 */
export const noFunctionAnswer = (r: Response) => !isJson(r) && (r.ok || r.status === 404 || r.status === 405);

/** Seconds the server asked us to wait, from Retry-After in seconds or as an HTTP date, or null. */
export function retryAfterSeconds(r: Response, now = Date.now()): number | null {
  const v = r.headers.get('retry-after')?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    return n > 0 ? n : null;
  }
  const t = Date.parse(v);
  return Number.isFinite(t) && t > now ? Math.ceil((t - now) / 1000) : null;
}

async function get(url: string, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(LOAD_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'TimeoutError' || (name === 'AbortError' && timeout.aborted))
      throw new LoadError(`The data service did not answer within ${LOAD_TIMEOUT_MS / 1000} seconds. Press Retry, or try again in a minute.`, true);
    if (name === 'AbortError') throw e;
    throw new LoadError(
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You seem to be offline. Check the connection and press Retry.'
        : 'The data service could not be reached. Check the connection and press Retry.',
      true,
    );
  }
}

/** Bundled snapshot first, then the live serverless proxy. Uploads come only from this tab's memory. */
function loadDaily(sym: string): Promise<SymbolBars> {
  const hit = cache.get(sym);
  if (hit) return hit;
  if (isUploadSymbol(sym))
    return Promise.reject(
      new LoadError(
        `This link was made with an uploaded file called ${displaySymbol(sym)}. Uploaded prices never leave the browser they were loaded in and are not stored in links, so upload the same file again in step 1, or type a ticker to use market data instead.`,
        false,
      ),
    );
  const p = (async () => {
    const idx = await loadIndex().catch(() => null);
    // If the index itself failed to load, still try the snapshot path before going live.
    if (!idx || idx.assets.some((a) => a.s === sym)) {
      const r = await get(`/data/${encodeURIComponent(sym)}.json`).catch((e) => (idx ? Promise.reject(e) : null));
      if (r?.ok && isJson(r)) return (await r.json()) as SymbolBars;
    }
    return fetchLive(sym, '1d');
  })();
  cache.set(sym, p);
  p.catch(() => cache.delete(sym));
  return p;
}

async function fetchLive(sym: string, interval: '1d' | '1h'): Promise<SymbolBars> {
  const hourly = interval === '1h';
  const r = await get(`/api/bars?symbol=${encodeURIComponent(sym)}${hourly ? '&interval=1h' : ''}`);
  const what = hourly ? 'hourly' : 'daily';
  if (!isJson(r) && !noFunctionAnswer(r))
    throw new LoadError(
      r.status === 429
        ? `The data service is getting too many requests just now. Press Retry in a minute.`
        : `The data service had a problem answering for ${sym} just now (error ${r.status}). Press Retry, or try again in a minute.`,
      true,
    );
  if (!isJson(r))
    throw new LoadError(
      hourly
        ? `Hourly prices come live from Yahoo Finance, and this copy of Placebo has no live data function. Choose daily, weekly or monthly bars, or upload a CSV of hourly prices.`
        : `${sym} is not one of the bundled tickers, and this copy of Placebo has no live data function. Upload a CSV of its prices instead.`,
      false,
    );
  const body = await r.json().catch(() => ({}));
  if (r.status === 404 || r.status === 400)
    throw new LoadError(`Yahoo Finance has no ${what} prices for a ticker called ${sym}. Check the spelling; Yahoo writes share classes with a dash, as in BRK-B.`, false);
  if (!r.ok) throw new LoadError(`Yahoo Finance did not return ${what} prices for ${sym} just now. Press Retry, or try again in a minute.`, true);
  if (!body.d?.length || body.d.length < 50) throw new LoadError(`Yahoo Finance has fewer than 50 ${hourly ? 'hours' : 'days'} of prices for ${sym}, which is too little to test a rule on.`, false);
  return body as SymbolBars;
}

/**
 * Daily or hourly bars straight from the live proxy, skipping the bundled snapshot. The live
 * monitor uses this when the snapshot is too old for the last month of prices to join onto it.
 */
export function loadLiveHistory(symbol: string, interval: '1d' | '1h'): Promise<SymbolBars> {
  const key = `live|${symbol.toUpperCase()}|${interval}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = fetchLive(symbol.toUpperCase(), interval);
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

/**
 * Bars for a ticker or an upload at a bar size. Daily bars come from the bundled snapshot or the
 * live proxy; weekly and monthly bars are built from them in the browser, so they need no extra
 * request; hourly bars come live from Yahoo, which keeps about two years of them. An upload can be
 * shown at its own bar size or any coarser one.
 */
export function loadBars(symbol: string, interval: Interval = '1d'): Promise<SymbolBars> {
  const sym = symbol.toUpperCase();
  if (interval === '1d' && !isUploadSymbol(sym)) return loadDaily(sym);
  const key = `${sym}|${interval}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async (): Promise<SymbolBars> => {
    if (!isUploadSymbol(sym)) {
      if (interval === '1h') return fetchLive(sym, '1h');
      return { ...resample(await loadDaily(sym), interval), interval };
    }
    const base = await loadDaily(sym);
    const own = base.interval ?? '1d';
    // An intraday file fills the intraday slot at its own bar size, whether hours or minutes.
    if (own === interval || (interval === '1h' && isIntraday(own))) return base;
    if (!canShowUploadAs(own, interval))
      throw new LoadError(
        `The uploaded file holds ${unitOf(own).many}, which cannot be turned into ${unitOf(interval).many}. Choose ${uploadChoices(own)
          .map((i) => unitOf(i).label.toLowerCase())
          .join(' or ')} bars for this file.`,
        false,
      );
    const daily = own === '1d' ? base : resample(base, '1d');
    return { ...(interval === '1d' ? daily : resample(daily, interval as '1wk' | '1mo')), interval };
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

/**
 * Whether an upload with bars of size `own` can be shown as `to`: its own size, or days, weeks
 * and months built from finer bars. An intraday file of any size takes the intraday slot as it
 * is: hours are never built from minutes, because markets open at different minutes past the
 * hour and the hours would not line up with Yahoo's.
 */
export function canShowUploadAs(own: string, to: Interval): boolean {
  if (own === to) return true;
  if (to === '1h') return isIntraday(own);
  if (/^\d+[mh]$/.test(own) || own === '1d') return true;
  return own === '1wk' && to === '1mo';
}

export const uploadChoices = (own: string): Interval[] => (['1h', '1d', '1wk', '1mo'] as Interval[]).filter((i) => canShowUploadAs(own, i));

export { parseOhlcvCsv, DIALECT_LABEL, type ParsedCsv, type Dialect } from './csv';
