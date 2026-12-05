/**
 * Placebo test: would random entries have done just as well?
 *
 * Each placebo run keeps everything about the strategy except *when* it trades:
 * the same number of trades, the same holding periods (shuffled), the same side,
 * position size and costs, but entry dates placed at random, non-overlapping
 * points in the same window. If the real strategy doesn't clearly beat most of
 * these placebos, its rules aren't adding anything beyond market exposure.
 *
 * This is a permutation-style test, so it makes no assumption about the shape
 * of returns (unlike the t-test on trade returns).
 */
import type { BacktestResult, Bars } from './engine';
import type { Strategy } from './strategy';

export interface PlaceboResult {
  /** Compounded return of the real strategy's trades. */
  actual: number;
  /** Compounded return of each placebo run. */
  samples: number[];
  /** Share of placebo runs the strategy beat. */
  beat: number;
  /** One-sided p-value: chance a placebo does at least as well. */
  pValue: number;
  runs: number;
  trades: number;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `perRunSeed` restarts the random numbers at the start of every run, from the seed and the run
 * number. The breadth test uses it so that run r of every symbol in a basket draws the same
 * numbers: when the symbols share a calendar and trade about as often, their placebo trades
 * then fall at about the same dates, as the real strategy's trades on correlated markets do.
 */
export function placeboTest(bars: Bars, result: BacktestResult, strategy: Strategy, opts: { runs?: number; seed?: number; perRunSeed?: boolean } = {}): PlaceboResult | null {
  const trades = result.trades;
  const n = trades.length;
  if (n === 0) return null;
  const runs = opts.runs ?? 500;
  const seed = opts.seed ?? 1;
  let rand = rng(seed);
  const size = Math.min(Math.max(strategy.sizePct, 1), 100) / 100;
  const cost = (strategy.costs.slippageBps + strategy.costs.commissionBps) / 10_000;
  const dir = strategy.side === 'long' ? 1 : -1;
  const start = result.start;
  const end = result.end; // exclusive

  // each trade occupies its entry bar through its exit bar
  const durations = trades.map((t) => Math.max(0, t.bars));
  const occupied = durations.reduce((s, d) => s + d + 1, 0);
  const free = end - start - occupied;
  if (free < 0) return null;

  const tradeReturn = (e: number, dur: number) => {
    const entry = bars.o[e];
    const exit = dur === 0 ? bars.c[e] : bars.o[e + dur];
    const buy = dir === 1 ? entry * (1 + cost) : exit * (1 + cost);
    const sell = dir === 1 ? exit * (1 - cost) : entry * (1 - cost);
    return dir === 1 ? sell / buy - 1 : (sell - buy) / entry;
  };

  const actual = trades.reduce((eq, t) => eq * (1 + size * t.returnPct), 1) - 1;
  const samples: number[] = [];
  const order = durations.slice();
  const cuts = new Array<number>(n);
  for (let r = 0; r < runs; r++) {
    if (opts.perRunSeed) rand = rng(Math.imul(seed, 0x9e3779b1) ^ Math.imul(r + 1, 0x85ebca6b));
    // shuffle holding periods (Fisher-Yates)
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    // split the free bars into n+1 random gaps (sorted uniform cut points)
    for (let i = 0; i < n; i++) cuts[i] = Math.floor(rand() * (free + 1));
    cuts.sort((a, b) => a - b);
    let pos = start;
    let prevCut = 0;
    let eq = 1;
    for (let i = 0; i < n; i++) {
      pos += cuts[i] - prevCut;
      prevCut = cuts[i];
      eq *= 1 + size * tradeReturn(pos, order[i]);
      pos += order[i] + 1;
    }
    samples.push(eq - 1);
  }
  const atLeast = samples.filter((s) => s >= actual).length;
  return { actual, samples, beat: samples.filter((s) => s < actual).length / runs, pValue: (atLeast + 1) / (runs + 1), runs, trades: n };
}

/** Equal-width histogram of placebo returns for display. */
export function histogram(xs: number[], bins = 30, include?: number): { lo: number; hi: number; count: number }[] {
  let lo = Math.min(...xs, include ?? Infinity);
  let hi = Math.max(...xs, include ?? -Infinity);
  if (hi - lo < 1e-9) {
    lo -= 0.01;
    hi += 0.01;
  }
  const w = (hi - lo) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ lo: lo + i * w, hi: lo + (i + 1) * w, count: 0 }));
  for (const x of xs) out[Math.min(bins - 1, Math.floor((x - lo) / w))].count++;
  return out;
}
