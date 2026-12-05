import { describe, expect, it } from 'vitest';
import { barTime, barsPerYearOf, coarserIntervals, detectInterval, resample } from './timeframe';
import { runBacktest, type Bars } from './engine';
import { computeStats } from './metrics';
import { defaultStrategy, type Strategy } from './strategy';

const day = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/** Weekday daily bars from `from`, with prices that make each bar easy to recognise. */
function weekdays(from: string, n: number): Bars {
  const b: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
  let d = day(from);
  for (let i = 0; i < n; d++) {
    const wd = (d + 4) % 7; // 0 = Sunday
    if (wd === 0 || wd === 6) continue;
    b.d.push(d);
    b.o.push(100 + i);
    b.h.push(100 + i + 0.5 + (i % 3));
    b.l.push(99 + i - (i % 2));
    b.c.push(100.25 + i);
    b.v.push(10 + i);
    i++;
  }
  return b;
}

describe('bar sizes', () => {
  it('builds Monday-to-Friday weeks with the first open, extremes, last close and summed volume', () => {
    const b = weekdays('2024-01-03', 13); // Wed 3 Jan to Fri 19 Jan 2024
    const w = resample(b, '1wk');
    expect(w.d.map((x) => barTime(x))).toEqual(['2024-01-03', '2024-01-08', '2024-01-15']);
    // first week: Wed, Thu, Fri = bars 0..2
    expect(w.o[0]).toBe(b.o[0]);
    expect(w.c[0]).toBe(b.c[2]);
    expect(w.h[0]).toBe(Math.max(...b.h.slice(0, 3)));
    expect(w.l[0]).toBe(Math.min(...b.l.slice(0, 3)));
    expect(w.v[0]).toBe(b.v[0] + b.v[1] + b.v[2]);
    expect(w.c[2]).toBe(b.c[12]);
  });

  it('builds calendar months and keeps a partial last month', () => {
    const b = weekdays('2024-01-29', 30); // into March
    const m = resample(b, '1mo');
    expect(m.d.map((x) => barTime(x).slice(0, 7))).toEqual(['2024-01', '2024-02', '2024-03']);
    expect(m.c[m.c.length - 1]).toBe(b.c[b.c.length - 1]);
  });

  it('builds days from intraday bars by local date', () => {
    const h: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < 7; i++) {
        h.d.push(day('2024-01-02') + k + (9.5 + i) / 24);
        h.o.push(10 + i);
        h.h.push(11 + i);
        h.l.push(9 + i);
        h.c.push(10.5 + i);
        h.v.push(1);
      }
    const d = resample(h, '1d');
    expect(d.d).toEqual([day('2024-01-02'), day('2024-01-03')]);
    expect(d.o[0]).toBe(10);
    expect(d.c[0]).toBe(16.5);
    expect(d.v[0]).toBe(7);
  });

  it('recognises bar sizes from the gaps between bars', () => {
    expect(detectInterval(weekdays('2024-01-01', 60).d)).toBe('1d');
    expect(detectInterval(resample(weekdays('2020-01-01', 400), '1wk').d)).toBe('1wk');
    expect(detectInterval(resample(weekdays('2015-01-01', 1500), '1mo').d)).toBe('1mo');
    const hours = Array.from({ length: 50 }, (_, i) => 19_000 + Math.floor(i / 7) + (9.5 + (i % 7)) / 24);
    expect(detectInterval(hours)).toBe('1h');
    expect(detectInterval(Array.from({ length: 50 }, (_, i) => 19_000 + (i * 15) / 1440))).toBe('15m');
    expect(coarserIntervals('1d')).toEqual(['1d', '1wk', '1mo']);
    expect(coarserIntervals('15m')).toEqual(['1h', '1d', '1wk', '1mo']);
  });

  it('annualizes each bar size with its own count of bars a year', () => {
    const d = weekdays('2010-01-01', 2520);
    expect(barsPerYearOf(d.d)).toBe(252);
    expect(barsPerYearOf(Array.from({ length: 800 }, (_, i) => 15_000 + i))).toBe(365);
    expect(barsPerYearOf(resample(d, '1wk').d)).toBe(52);
    expect(barsPerYearOf(resample(d, '1mo').d)).toBe(12);
    // US stock hours: seven bars a weekday
    const stockHours: number[] = [];
    for (const x of d.d.slice(0, 500)) for (let i = 0; i < 7; i++) stockHours.push(x + (9.5 + i) / 24);
    expect(barsPerYearOf(stockHours)).toBeGreaterThan(1700);
    expect(barsPerYearOf(stockHours)).toBeLessThan(1850);
    // crypto hours: 24 a day, every day
    const cryptoHours = Array.from({ length: 24 * 400 }, (_, i) => 19_000 + i / 24);
    expect(barsPerYearOf(cryptoHours)).toBeCloseTo(8766, -1);
  });

  it('writes intraday times with the clock and daily ones without', () => {
    expect(barTime(day('2024-03-01') + 14.5 / 24, '1h')).toBe('2024-03-01 14:30');
    expect(barTime(day('2024-03-01'), '1d')).toBe('2024-03-01');
  });
});

describe('the engine on other bar sizes', () => {
  const strategy: Strategy = {
    ...defaultStrategy(),
    entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'indicator', id: 'SMA', params: [5], output: 'value' } }] },
    exit: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'lt', right: { type: 'indicator', id: 'SMA', params: [5], output: 'value' } }] },
  };

  it('fills hourly signals at the next hour, even across the night', () => {
    const h: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
    for (let i = 0; i < 70; i++) {
      h.d.push(19_000 + Math.floor(i / 7) + (9.5 + (i % 7)) / 24);
      const px = 100 + 10 * Math.sin(i / 6);
      h.o.push(px - 0.1);
      h.h.push(px + 1);
      h.l.push(px - 1);
      h.c.push(px);
      h.v.push(1);
    }
    h.interval = '1h';
    const r = runBacktest(h, strategy);
    expect(r.trades.length).toBeGreaterThan(1);
    for (const t of r.trades) expect(t.entryPrice).toBeCloseTo(h.o[t.entryIndex] * (1 + strategy.costs.slippageBps / 10_000), 10);
    const st = computeStats(r, h.d);
    expect(Number.isFinite(st.sharpe)).toBe(true);
    // ten trading days of hours: the CAGR span is the calendar time they cover, not 70 days
    expect(st.cagr).toBeCloseTo(Math.pow(1 + st.totalReturn, 365.25 / (h.d[69] - h.d[0])) - 1, 8);
  });

  it('gives the same trades on weekly bars built here as on the same weeks given directly', () => {
    const d = weekdays('2015-01-05', 1500);
    for (let i = 0; i < d.c.length; i++) {
      const px = 100 * Math.exp(0.3 * Math.sin(i / 40));
      d.o[i] = px * 0.999;
      d.h[i] = px * 1.01;
      d.l[i] = px * 0.99;
      d.c[i] = px;
    }
    const w = resample(d, '1wk');
    const copy: Bars = { d: [...w.d], o: [...w.o], h: [...w.h], l: [...w.l], c: [...w.c], v: [...w.v] };
    const a = runBacktest(w, strategy);
    const b = runBacktest(copy, strategy);
    expect(a.trades.length).toBeGreaterThan(3);
    expect(a.trades).toEqual(b.trades);
    expect(barsPerYearOf(w.d)).toBe(52);
  });
});
