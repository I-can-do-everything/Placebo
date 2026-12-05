/**
 * Bar sizes. Every bar series keeps its times in `d` as days since 1970-01-01, in the market's
 * own wall-clock time: whole numbers for daily and longer bars, fractions of a day for intraday
 * bars (09:30 is day + 0.395833...). The engine, the indicators and the placebo test only ever
 * count bars, so they work the same on any bar size; what changes is how bars turn into years
 * (annualizing), how times are written, and the words used for one bar.
 */
import type { Bars } from './engine';

export type Interval = '1h' | '1d' | '1wk' | '1mo';
export const INTERVALS: Interval[] = ['1h', '1d', '1wk', '1mo'];
export const isInterval = (x: unknown): x is Interval => typeof x === 'string' && (INTERVALS as string[]).includes(x);

/** Words for one bar of each size, for sentences such as "a 20-day average" or "held 3 weeks". */
export const UNIT: Record<Interval, { one: string; many: string; adj: string; label: string }> = {
  '1h': { one: 'hour', many: 'hours', adj: 'hour', label: 'Hourly' },
  '1d': { one: 'day', many: 'days', adj: 'day', label: 'Daily' },
  '1wk': { one: 'week', many: 'weeks', adj: 'week', label: 'Weekly' },
  '1mo': { one: 'month', many: 'months', adj: 'month', label: 'Monthly' },
};

/** Words for one bar of whatever size a series has, including intraday sizes found in uploads. */
export function unitOf(interval: string | undefined): { one: string; many: string; adj: string; label: string } {
  if (interval && isInterval(interval)) return UNIT[interval];
  const m = interval?.match(/^(\d+)m$/);
  if (m) return { one: `${m[1]}-minute bar`, many: `${m[1]}-minute bars`, adj: `${m[1]}-minute bar`, label: `${m[1]}-minute` };
  const h = interval?.match(/^(\d+)h$/);
  if (h) return { one: `${h[1]}-hour bar`, many: `${h[1]}-hour bars`, adj: `${h[1]}-hour bar`, label: `${h[1]}-hour` };
  return UNIT['1d'];
}

/** True for bars shorter than a day. */
export const isIntraday = (interval: string | undefined) => !!interval && /^\d+[mh]$/.test(interval);

/**
 * The bar size of a series, from the most common gap between consecutive bars: a few minutes or
 * hours for intraday files, one to four days for daily bars (weekends and holidays make gaps of
 * up to four days), about a week or a month otherwise.
 */
export function detectInterval(d: ArrayLike<number>): string {
  const gaps: number[] = [];
  for (let i = 1; i < d.length && gaps.length < 2000; i++) {
    const g = d[i] - d[i - 1];
    if (g > 0) gaps.push(g);
  }
  if (!gaps.length) return '1d';
  // The mode is more robust than the median: overnight and weekend gaps do not move it.
  const counts = new Map<number, number>();
  for (const g of gaps) {
    const k = Math.round(g * 1440); // minutes
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let mode = 0;
  let best = -1;
  for (const [k, c] of counts) if (c > best || (c === best && k < mode)) [mode, best] = [k, c];
  if (mode < 60) return `${Math.max(1, mode)}m`;
  if (mode < 1440 - 60) return mode % 60 === 0 && mode / 60 > 1 ? `${mode / 60}h` : mode === 60 ? '1h' : `${mode}m`;
  const days = mode / 1440;
  if (days <= 4.5) return '1d';
  if (days <= 10) return '1wk';
  if (days >= 25 && days <= 35) return '1mo';
  return '1d';
}

/** How fine a bar size is, in minutes, for comparing sizes. */
export function intervalMinutes(interval: string): number {
  const m = interval.match(/^(\d+)(m|h|d|wk|mo)$/);
  if (!m) return 1440;
  const k = ({ m: 1, h: 60, d: 1440, wk: 10_080, mo: 43_200 } as Record<string, number>)[m[2]];
  return +m[1] * k;
}

/** The bar sizes a series can be shown at: its own and any coarser standard size. */
export function coarserIntervals(base: string): Interval[] {
  const b = intervalMinutes(base);
  return INTERVALS.filter((i) => intervalMinutes(i) >= b && (i !== '1h' || b <= 60));
}

const DAY_MS = 86_400_000;

/** Day number of the Monday that starts the week holding day `day` (1970-01-01 was a Thursday). */
const weekStart = (day: number) => day - ((Math.floor(day) + 3) % 7);
const monthKey = (day: number) => {
  const dt = new Date(Math.floor(day) * DAY_MS);
  return dt.getUTCFullYear() * 12 + dt.getUTCMonth();
};

/**
 * Combine bars into coarser ones: weeks that start on Monday, calendar months, or calendar days
 * (from intraday bars). The open is the first bar's open, the high and low the extremes, the
 * close the last close and the volume the sum. Each new bar is dated by the first bar it holds,
 * so a weekly bar carries the date of that week's first trading day. A week or month still in
 * progress at the end of the data becomes a last, partial bar.
 */
export function resample<T extends Bars>(bars: T, to: '1d' | '1wk' | '1mo'): T {
  const key = to === '1wk' ? weekStart : to === '1mo' ? monthKey : (x: number) => Math.floor(x);
  const out = { ...bars, d: [] as number[], o: [] as number[], h: [] as number[], l: [] as number[], c: [] as number[], v: [] as number[] };
  let cur = NaN;
  for (let i = 0; i < bars.d.length; i++) {
    const k = key(bars.d[i]);
    const j = out.d.length - 1;
    if (k === cur && j >= 0) {
      out.h[j] = Math.max(out.h[j], bars.h[i]);
      out.l[j] = Math.min(out.l[j], bars.l[i]);
      out.c[j] = bars.c[i];
      out.v[j] += bars.v[i] ?? 0;
    } else {
      cur = k;
      out.d.push(to === '1d' ? Math.floor(bars.d[i]) : bars.d[i]);
      out.o.push(bars.o[i]);
      out.h.push(bars.h[i]);
      out.l.push(bars.l[i]);
      out.c.push(bars.c[i]);
      out.v.push(bars.v[i] ?? 0);
    }
  }
  return out as T;
}

/**
 * Bars per year, for annualizing returns and volatility. Daily bars use the conventions 252 (a
 * market that closes at weekends) or 365 (one that trades every day, such as crypto). Weekly and
 * monthly bars use 52 and 12. Intraday bars use the number actually seen per year in the window,
 * because the hours a market is open differ widely: about 1,764 hourly bars a year for US stocks
 * (seven a day) against 8,760 for crypto.
 */
export function barsPerYearOf(days: ArrayLike<number>, start = 0, end = days.length): number {
  const n = end - start;
  if (n < 2) return 252;
  const years = (days[end - 1] - days[start]) / 365.25;
  if (!(years > 0)) return 252;
  const density = (n - 1) / years;
  if (density > 400 * 1.5) {
    // Intraday. A short window can sit across a holiday, so round to a whole number of bars a week.
    return Math.round((density * 7) / 365.25) * (365.25 / 7);
  }
  if (density >= 30 && density < 90) return 52;
  if (density >= 6 && density < 30) return 12;
  if (n < 30) return 252;
  return density > 300 ? 365 : 252;
}

const pad = (x: number) => String(x).padStart(2, '0');

/** A bar's time for display: "2024-03-01" for daily and longer bars, "2024-03-01 14:30" intraday. */
export function barTime(day: number, interval?: string): string {
  const dt = new Date(Math.round(day * 1440) * 60_000);
  const date = dt.toISOString().slice(0, 10);
  return isIntraday(interval) ? `${date} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}` : date;
}

/** First and last+1 bar index inside the chosen calendar years. */
export function yearWindow(d: ArrayLike<number>, startYear: number | null, endYear: number | null): { start: number; end: number } {
  const yearOf = (i: number) => new Date(Math.floor(d[i]) * 86_400_000).getUTCFullYear();
  let start = 0;
  let end = d.length;
  if (startYear) while (start < end - 1 && yearOf(start) < startYear) start++;
  if (endYear) while (end > start + 1 && yearOf(end - 1) > endYear) end--;
  return { start, end };
}
