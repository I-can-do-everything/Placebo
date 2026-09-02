import type { Bars } from '../core/engine';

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
}

let indexPromise: Promise<{ updated: string; assets: AssetInfo[] }> | null = null;
const cache = new Map<string, Promise<SymbolBars>>();

export function loadIndex() {
  indexPromise ??= fetch('/data/index.json').then((r) => {
    if (!r.ok) throw new Error('Failed to load data index');
    return r.json();
  });
  return indexPromise;
}

export function registerUpload(b: SymbolBars) {
  cache.set(b.symbol, Promise.resolve(b));
}

/** Bundled snapshot first, then the live serverless proxy. */
export function loadBars(symbol: string): Promise<SymbolBars> {
  const sym = symbol.toUpperCase();
  const hit = cache.get(sym);
  if (hit) return hit;
  const p = (async () => {
    const idx = await loadIndex().catch(() => null);
    if (idx?.assets.some((a) => a.s === sym)) {
      const r = await fetch(`/data/${encodeURIComponent(sym)}.json`);
      if (r.ok) return (await r.json()) as SymbolBars;
    }
    const r = await fetch(`/api/bars?symbol=${encodeURIComponent(sym)}`);
    if (!(r.headers.get('content-type') ?? '').includes('json')) {
      throw new Error(`${sym} isn't bundled and the live data function isn't available on this host. Upload a CSV instead.`);
    }
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? `Could not load ${sym}`);
    if (!body.d?.length || body.d.length < 50) throw new Error(`Not enough data for ${sym}`);
    return body as SymbolBars;
  })();
  cache.set(sym, p);
  p.catch(() => cache.delete(sym));
  return p;
}

/** Parse an OHLCV CSV (Yahoo, Stooq, TradingView, broker exports). */
export function parseOhlcvCsv(text: string, symbol: string): SymbolBars {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 30) throw new Error('Need at least 30 rows of data');
  const delim = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const head = lines[0].split(delim).map((h) => h.trim().toLowerCase().replace(/"/g, ''));
  const find = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const di = find('date', 'time', 'timestamp');
  const oi = find('open', 'o');
  const hi = find('high', 'h');
  const li = find('low', 'l');
  const ci = find('close', 'c', 'price');
  const ai = head.findIndex((h) => h.includes('adj'));
  const vi = find('volume', 'vol', 'v');
  if (di < 0 || ci < 0) throw new Error('Need at least Date and Close columns');
  const rows: number[][] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(delim).map((c) => c.trim().replace(/"/g, ''));
    const raw = cells[di];
    const ts = /^\d{9,13}$/.test(raw) ? (raw.length > 10 ? +raw : +raw * 1000) : Date.parse(raw.length === 10 ? raw + 'T00:00:00Z' : raw);
    const num = (i: number) => (i < 0 ? NaN : parseFloat(cells[i]?.replace(/[$,]/g, '') ?? ''));
    const c = num(ci);
    if (!Number.isFinite(ts) || !Number.isFinite(c) || c <= 0) continue;
    const k = ai >= 0 && Number.isFinite(num(ai)) ? num(ai) / c : 1;
    const o = Number.isFinite(num(oi)) ? num(oi) : c;
    const h = Number.isFinite(num(hi)) ? num(hi) : Math.max(o, c);
    const l = Number.isFinite(num(li)) ? num(li) : Math.min(o, c);
    rows.push([Math.floor(ts / 86400000), o * k, Math.max(h, o, c) * k, Math.min(l, o, c) * k, c * k, Number.isFinite(num(vi)) ? num(vi) : 0]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  const out: SymbolBars = { symbol: symbol.toUpperCase(), name: `${symbol.toUpperCase()} (uploaded)`, d: [], o: [], h: [], l: [], c: [], v: [] };
  for (const r of rows) {
    if (out.d.length && out.d[out.d.length - 1] === r[0]) continue;
    out.d.push(r[0]);
    out.o.push(r[1]);
    out.h.push(r[2]);
    out.l.push(r[3]);
    out.c.push(r[4]);
    out.v.push(r[5]);
  }
  if (out.d.length < 30) throw new Error('Not enough valid rows');
  return out;
}
