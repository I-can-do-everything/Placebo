import { describe, expect, it } from 'vitest';
import { breadthCounts, breadthSymbol, combineBreadth, yearWindow, type BreadthPart, type BreadthRow } from './breadth';
import { runBacktest, type Bars } from './engine';
import { placeboTest } from './placebo';
import { TEMPLATES } from './strategy';

function walk(seed: number, n = 1500): Bars {
  let a = seed;
  const rand = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
  const b: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
  let px = 100;
  for (let i = 0; i < n; i++) {
    const o = px * (1 + (rand() - 0.5) * 0.004);
    const c = o * (1 + (rand() - 0.49) * 0.03);
    b.d.push(14_000 + i);
    b.o.push(o);
    b.h.push(Math.max(o, c) * 1.004);
    b.l.push(Math.min(o, c) * 0.996);
    b.c.push(c);
    b.v.push(1e6);
    px = c;
  }
  return b;
}

const row = (r: Partial<BreadthRow>): BreadthRow => ({
  symbol: 'X',
  name: 'X',
  bars: 100,
  from: 0,
  to: 1,
  trades: 10,
  totalReturn: 0,
  buyHoldReturn: 0,
  cagr: 0,
  sharpe: 0,
  maxDrawdown: 0,
  excessPValue: 0.5,
  placeboP: 0.5,
  beat: 0.5,
  ...r,
});
const part = (symbol: string, actual: number, samples: number[]): BreadthPart => ({ row: row({ symbol }), actualLog: actual, sampleLogs: Float64Array.from(samples) });

describe('breadth test', () => {
  it('gives each symbol the same placebo p-value as the single-market view', () => {
    const bars = walk(7);
    const s = TEMPLATES[0].strategy;
    const p = breadthSymbol('W', 'Walk', bars, s, { runs: 200, seed: 42, startYear: null, endYear: null })!;
    const r = runBacktest(bars, s, { start: 0, end: bars.d.length, initialCapital: 10_000 });
    expect(p.row.trades).toBe(r.trades.length);
    expect(p.row.placeboP).toBe(placeboTest(bars, r, s, { runs: 200, seed: 42 })?.pValue);
    expect(p.sampleLogs).toHaveLength(200);
  });

  it('draws the same placebo dates for every symbol in a run, so correlated markets stay correlated', () => {
    const bars = walk(11);
    const s = TEMPLATES[0].strategy;
    const r = runBacktest(bars, s);
    const a = placeboTest(bars, r, s, { runs: 50, seed: 5, perRunSeed: true })!;
    // A copy of the same market with prices scaled: the same random dates give the same returns.
    const scaled = { ...bars, o: bars.o.map((x) => x * 3), h: bars.h.map((x) => x * 3), l: bars.l.map((x) => x * 3), c: bars.c.map((x) => x * 3) };
    const b = placeboTest(scaled, runBacktest(scaled, s), s, { runs: 50, seed: 5, perRunSeed: true })!;
    for (let i = 0; i < 50; i++) expect(b.samples[i]).toBeCloseTo(a.samples[i], 10);
    // The ordinary test is unchanged by the option's existence.
    expect(placeboTest(bars, r, s, { runs: 50, seed: 5 })!.samples).not.toEqual(a.samples);
  });

  it('combines symbols by their average log growth against the same average for each placebo run', () => {
    const parts = [part('A', 0.3, [0, 0.1, 0.2, 0.5]), part('B', 0.1, [0, 0.1, 0.2, -0.5])];
    // averages per run: 0, 0.1, 0.2, 0; observed 0.2 -> one run at or above it
    const c = combineBreadth(parts)!;
    expect(c.observed).toBeCloseTo(0.2, 12);
    expect(c.pValue).toBeCloseTo(2 / 5, 12);
    expect(c.n).toBe(2);
    expect(c.withoutBest).toBeNull();
  });

  it('repeats the combined test without the symbol that did best against its own placebos', () => {
    const flat = Array.from({ length: 99 }, (_, i) => (i - 49) / 1000);
    const parts = [part('STAR', 1, flat), part('B', 0.01, flat), part('C', 0.0, flat), part('D', -0.01, flat)];
    const c = combineBreadth(parts)!;
    expect(c.pValue).toBeLessThan(0.02);
    expect(c.withoutBest?.symbol).toBe('STAR');
    expect(c.withoutBest!.pValue).toBeGreaterThan(0.3);
  });

  it('leaves out symbols that never traded and counts the rest', () => {
    const parts = [part('A', 0.1, [0, 0]), { ...part('Z', 0, []), row: row({ symbol: 'Z', trades: 0, placeboP: null }) }];
    expect(combineBreadth(parts)!.n).toBe(1);
    const counts = breadthCounts([row({ totalReturn: 0.2, buyHoldReturn: 0.1, placeboP: 0.01 }), row({ totalReturn: -0.1, buyHoldReturn: 0.3 }), row({ trades: 0, placeboP: null })]);
    expect(counts).toMatchObject({ symbols: 3, traded: 2, profitable: 1, beatHold: 1, passPlacebo: 1 });
    expect(counts.expectedByChance).toBeCloseTo(0.1, 12);
  });

  it('cuts each symbol to the chosen calendar years', () => {
    const d = [Date.UTC(2019, 11, 31), Date.UTC(2020, 0, 2), Date.UTC(2021, 5, 1), Date.UTC(2022, 0, 3)].map((x) => x / 86_400_000);
    expect(yearWindow(d, 2020, 2021)).toEqual({ start: 1, end: 3 });
    expect(yearWindow(d, null, null)).toEqual({ start: 0, end: 4 });
  });
});
