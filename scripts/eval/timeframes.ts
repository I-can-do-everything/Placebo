/**
 * Checks the bar sizes against Yahoo Finance's own.
 *
 *  1. Weekly and monthly bars that the app builds from daily bars (src/core/timeframe.ts) against
 *     Yahoo's interval=1wk and interval=1mo bars, both adjusted for splits and dividends.
 *  2. Hourly bars from the proxy (server/yahoo.ts), combined into days, against Yahoo's daily bars
 *     before adjustment, which shows the hours are on the right local clock and none are missing.
 *
 *   npx tsx scripts/eval/timeframes.ts [--quick]
 *
 * Raw responses are cached in .cache/eval/timeframes (gitignored).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchYahooBars, localOffset } from '../../server/yahoo';
import { resample } from '../../src/core/timeframe';
import type { Bars } from '../../src/core/engine';
import { CACHE, log, quick, writeResult } from './common';
import { HELD_OUT } from './universe';

const DIR = join(CACHE, 'timeframes');
mkdirSync(DIR, { recursive: true });
const tickers = HELD_OUT.slice(0, quick ? 3 : 12);
/** A Monday: Yahoo starts its weeks on the weekday of the first requested day. */
const FROM = Math.floor(Date.UTC(2010, 0, 4) / 86_400_000);

async function chart(symbol: string, interval: string, period1: number): Promise<any> {
  const f = join(DIR, `${symbol}-${interval}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${period1}&period2=9999999999&interval=${interval}&events=div%2Csplit&includeAdjustedClose=true`;
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; placebo-eval/1.0)' } });
  if (!r.ok) throw new Error(`${symbol} ${interval}: HTTP ${r.status}`);
  const j = await r.json();
  writeFileSync(f, JSON.stringify(j));
  await new Promise((res) => setTimeout(res, 300));
  return j;
}

/** Yahoo's own coarse bars, rescaled by adjusted close over close like the daily ones. */
function yahooBars(j: any): Bars {
  const r = j.chart.result[0];
  const q = r.indicators.quote[0];
  const adj = r.indicators.adjclose?.[0]?.adjclose ?? q.close;
  const off = localOffset(r.meta.exchangeTimezoneName, r.meta.gmtoffset ?? 0);
  const b: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < r.timestamp.length; i++) {
    const v = [q.open[i], q.high[i], q.low[i], q.close[i], adj[i]];
    if (v.some((x: number | null) => x == null || !(x > 0))) continue;
    const k = v[4] / v[3];
    b.d.push(Math.floor((r.timestamp[i] + off(r.timestamp[i])) / 86400));
    b.o.push(v[0] * k);
    b.h.push(v[1] * k);
    b.l.push(v[2] * k);
    b.c.push(v[4]);
    b.v.push(q.volume[i] ?? 0);
  }
  return b;
}

const rel = (a: number, b: number) => Math.abs(a / b - 1);
const quant = (xs: number[], q: number) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))] : NaN;
};

const coarse: Record<string, { bars: number; matched: number; close: number[]; ohl: number[]; volume: number[]; offBy1bp: number; offWithDividend: number }> = {
  '1wk': { bars: 0, matched: 0, close: [], ohl: [], volume: [], offBy1bp: 0, offWithDividend: 0 },
  '1mo': { bars: 0, matched: 0, close: [], ohl: [], volume: [], offBy1bp: 0, offWithDividend: 0 },
};
const hourly = { days: 0, matched: 0, closeErr: [] as number[], highErr: [] as number[], lowErr: [] as number[], openErr: [] as number[], firstBar: new Map<string, number>() };

for (const sym of tickers) {
  // 1. weekly and monthly
  const dailyJson = await chart(sym, '1d', FROM * 86400);
  const daily = yahooBars(dailyJson);
  // Days on which a dividend went ex, to see whether the bars that differ are the ones holding one.
  const dOff = localOffset(dailyJson.chart.result[0].meta.exchangeTimezoneName, 0);
  const divDays = new Set(Object.values(dailyJson.chart.result[0].events?.dividends ?? {}).map((x: any) => Math.floor((x.date + dOff(x.date)) / 86400)));
  for (const iv of ['1wk', '1mo'] as const) {
    const ours = resample(daily, iv);
    const theirs = yahooBars(await chart(sym, iv, FROM * 86400));
    // Yahoo dates a week by its Monday and a month by its first day; ours carry the first trading
    // day. Match on the week or month, and skip the last, possibly unfinished, bar.
    const key = (d: number) => (iv === '1wk' ? d - ((d + 3) % 7) : new Date(d * 864e5).toISOString().slice(0, 7));
    const map = new Map<string | number, number>();
    theirs.d.forEach((d, i) => map.set(key(d), i));
    const acc = coarse[iv];
    for (let i = 0; i < ours.d.length - 1; i++) {
      acc.bars++;
      const j = map.get(key(ours.d[i]));
      if (j == null) continue;
      acc.matched++;
      acc.close.push(rel(ours.c[i], theirs.c[j]));
      const e = Math.max(rel(ours.o[i], theirs.o[j]), rel(ours.h[i], theirs.h[j]), rel(ours.l[i], theirs.l[j]));
      acc.ohl.push(e);
      if (e > 1e-4) {
        acc.offBy1bp++;
        const endDay = i + 1 < ours.d.length ? ours.d[i + 1] : Infinity;
        if ([...divDays].some((x) => x >= ours.d[i] && x < endDay)) acc.offWithDividend++;
      }
      if (theirs.v[j] > 0) acc.volume.push(rel(ours.v[i], theirs.v[j]));
    }
  }
  // 2. hourly bars combined into days, against unadjusted daily bars
  const h = await fetchYahooBars(sym, 0, '1h');
  const hd = resample(h, '1d');
  const dj = (await chart(sym, '1d', FROM * 86400)).chart.result[0];
  const raw = new Map<number, { o: number; h: number; l: number; c: number }>();
  const off = localOffset(dj.meta.exchangeTimezoneName, dj.meta.gmtoffset ?? 0);
  const q = dj.indicators.quote[0];
  dj.timestamp.forEach((t: number, i: number) => {
    if (q.close[i] != null) raw.set(Math.floor((t + off(t)) / 86400), { o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] });
  });
  for (let i = 0; i < hd.d.length - 1; i++) {
    hourly.days++;
    const r = raw.get(hd.d[i]);
    if (!r) continue;
    hourly.matched++;
    hourly.closeErr.push(rel(hd.c[i], r.c));
    hourly.openErr.push(rel(hd.o[i], r.o));
    hourly.highErr.push(rel(hd.h[i], r.h));
    hourly.lowErr.push(rel(hd.l[i], r.l));
  }
  h.d.forEach((d, i) => {
    if (i > 0 && Math.floor(d) === Math.floor(h.d[i - 1])) return;
    const hm = new Date(Math.round(d * 1440) * 60000).toISOString().slice(11, 16);
    hourly.firstBar.set(hm, (hourly.firstBar.get(hm) ?? 0) + 1);
  });
  log(`${sym}: done`);
}

const summarise = (xs: number[]) => ({ n: xs.length, median: quant(xs, 0.5), p99: quant(xs, 0.99), max: quant(xs, 1), within1bp: xs.filter((x) => x <= 1e-4).length / xs.length, within10bp: xs.filter((x) => x <= 1e-3).length / xs.length });
const result = {
  tickers,
  from: '2010-01-04',
  coarse: Object.fromEntries(
    Object.entries(coarse).map(([k, v]) => [k, { bars: v.bars, matched: v.matched, close: summarise(v.close), openHighLow: summarise(v.ohl), volume: summarise(v.volume), offBy1bp: v.offBy1bp, offWithDividend: v.offWithDividend }]),
  ),
  hourly: {
    days: hourly.days,
    matched: hourly.matched,
    close: summarise(hourly.closeErr),
    open: summarise(hourly.openErr),
    high: summarise(hourly.highErr),
    low: summarise(hourly.lowErr),
    firstBarOfDay: Object.fromEntries([...hourly.firstBar].sort((a, b) => b[1] - a[1])),
  },
};
log(JSON.stringify(result, null, 1));
if (!quick) writeResult('timeframes', result);
