import type { Bars } from '../core/engine';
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
}

const isJson = (r: Response) => (r.headers.get('content-type') ?? '').includes('json');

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
export function loadBars(symbol: string): Promise<SymbolBars> {
  const sym = symbol.toUpperCase();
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
    const r = await get(`/api/bars?symbol=${encodeURIComponent(sym)}`);
    if (!isJson(r)) throw new LoadError(`${sym} is not one of the bundled tickers, and this copy of Placebo has no live data function. Upload a CSV of its prices instead.`, false);
    const body = await r.json().catch(() => ({}));
    if (r.status === 404 || r.status === 400)
      throw new LoadError(`Yahoo Finance has no daily prices for a ticker called ${sym}. Check the spelling; Yahoo writes share classes with a dash, as in BRK-B.`, false);
    if (!r.ok) throw new LoadError(`Yahoo Finance did not return prices for ${sym} just now. Press Retry, or try again in a minute.`, true);
    if (!body.d?.length || body.d.length < 50) throw new LoadError(`Yahoo Finance has fewer than 50 days of prices for ${sym}, which is too little to test a rule on.`, false);
    return body as SymbolBars;
  })();
  cache.set(sym, p);
  p.catch(() => cache.delete(sym));
  return p;
}

/** Earliest and latest dates accepted from a CSV, as days since 1970-01-01. */
const MIN_DAY = Math.floor(Date.UTC(1900, 0, 1) / 86_400_000);
const maxDay = () => Math.floor(Date.now() / 86_400_000) + 366;
/** A daily file covering more than this many years is almost certainly a broken export. */
const MAX_SPAN_YEARS = 150;

/** Parse a date cell: ISO, US-style, unix seconds or milliseconds, and European dd.mm.yyyy. */
function parseDate(raw: string): number {
  if (/^\d{9,13}$/.test(raw)) return raw.length > 10 ? +raw : +raw * 1000;
  const eu = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (eu) {
    const [, d, m, y] = eu.map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return NaN;
    return Date.UTC(y, m - 1, d);
  }
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw + 'T00:00:00Z' : raw);
}

/**
 * Parse an OHLCV CSV (Yahoo, Stooq, TradingView, broker exports, including semicolon
 * files with decimal commas). `name` is the short label shown for the upload.
 */
export function parseOhlcvCsv(text: string, name: string, fileName = `${name}.csv`): SymbolBars {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 30) throw new Error('Need at least 30 rows of data');
  const delim = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ';' : lines[0].includes('\t') && !lines[0].includes(',') ? '\t' : ',';
  const head = lines[0].split(delim).map((h) => h.trim().toLowerCase().replace(/"/g, ''));
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const di = find('date', 'time', 'timestamp', 'datum');
  const oi = find('open', 'o');
  const hi = find('high', 'h');
  const li = find('low', 'l');
  const ci = find('close', 'c', 'price', 'last');
  const ai = head.findIndex((h) => h.includes('adj'));
  const vi = find('volume', 'vol', 'v');
  if (di < 0 || ci < 0) throw new Error('Need at least Date and Close columns');
  const toNum = (s: string | undefined) => {
    if (s == null) return NaN;
    let t = s.replace(/[$\s]/g, '');
    // In a ";" file a comma is the decimal mark and any dots group thousands (1.234,56).
    t = delim === ';' && t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    return parseFloat(t);
  };
  const lo = MIN_DAY;
  const hiDay = maxDay();
  let outOfRange = 0;
  const rows: number[][] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(delim).map((c) => c.trim().replace(/"/g, ''));
    const ts = parseDate(cells[di] ?? '');
    const num = (i: number) => (i < 0 ? NaN : toNum(cells[i]));
    const c = num(ci);
    if (!Number.isFinite(ts) || !Number.isFinite(c) || c <= 0) continue;
    const day = Math.floor(ts / 86_400_000);
    if (day < lo || day > hiDay) {
      outOfRange++;
      continue;
    }
    const adj = num(ai);
    const k = ai >= 0 && Number.isFinite(adj) && adj > 0 ? adj / c : 1;
    const o = Number.isFinite(num(oi)) && num(oi) > 0 ? num(oi) : c;
    const h = Number.isFinite(num(hi)) ? num(hi) : Math.max(o, c);
    const l = Number.isFinite(num(li)) && num(li) > 0 ? num(li) : Math.min(o, c);
    const v = num(vi);
    rows.push([day, o * k, Math.max(h, o, c) * k, Math.min(l, o, c) * k, c * k, Number.isFinite(v) ? v : 0]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  const out: SymbolBars = { symbol: name.toUpperCase(), name: fileName, uploaded: { fileName }, d: [], o: [], h: [], l: [], c: [], v: [] };
  for (const r of rows) {
    if (out.d.length && out.d[out.d.length - 1] === r[0]) continue;
    out.d.push(r[0]);
    out.o.push(r[1]);
    out.h.push(r[2]);
    out.l.push(r[3]);
    out.c.push(r[4]);
    out.v.push(r[5]);
  }
  if (out.d.length < 30)
    throw new Error(
      outOfRange
        ? `Not enough valid rows. ${outOfRange} ${outOfRange === 1 ? 'row was' : 'rows were'} dated before 1900 or more than a year from now and ${outOfRange === 1 ? 'was' : 'were'} skipped`
        : 'Not enough valid rows',
    );
  if ((out.d[out.d.length - 1] - out.d[0]) / 365.25 > MAX_SPAN_YEARS) throw new Error(`The dates span more than ${MAX_SPAN_YEARS} years, which does not look like one daily price history`);
  return out;
}
