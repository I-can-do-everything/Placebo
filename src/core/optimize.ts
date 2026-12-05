/**
 * Grid-search optimizer with walk-forward style validation.
 * Parameters are fitted on the in-sample window only; the winner is then
 * evaluated on the untouched out-of-sample window, which is the number that matters.
 */
import { runBacktest, type Bars } from './engine';
import { barsPerYearOf, computeStats, type ObjectiveKey, type Stats } from './metrics';
import { dailyReturns, deflatedSharpe, maxDrawdownOf, pbo, sharpeOf, cagrOf, type PboResult } from './robust';
import { mean, sd } from './stats';
import { SeriesCache, type ParamRef, type Strategy } from './strategy';

export interface Axis {
  ref: ParamRef;
  values: number[];
}

export interface GridCell {
  x: number;
  y: number | null;
  score: number;
  stats: Stats;
}

export interface OptimizeResult {
  cells: GridCell[];
  xValues: number[];
  yValues: number[] | null;
  best: GridCell;
  bestStrategy: Strategy;
  inSample: Stats;
  outOfSample: Stats | null;
  /** Mean score of the best cell's neighbours ÷ best score. Near 1 = robust plateau, near 0 = lucky spike. */
  stability: number;
  /** Share of all parameter combinations with a positive in-sample return. */
  profitableShare: number;
  runs: number;
  /**
   * Deflated Sharpe ratio of the in-sample winner: the probability that its true Sharpe ratio is
   * above the best one `trials` settings with no skill would reach by luck. NaN when undefined.
   */
  deflated: { dsr: number; trials: number; benchmarkAnnual: number };
  /** Probability of backtest overfitting across the grid (null for grids under 2 settings or short windows). */
  pbo: PboResult | null;
}

export function axisValues(from: number, to: number, step: number, maxPoints = 25): number[] {
  if (step <= 0 || to < from) return [from];
  const n = Math.min(Math.floor((to - from) / step + 1e-9) + 1, maxPoints);
  return Array.from({ length: n }, (_, i) => +(from + i * step).toFixed(6));
}

export interface AxisPlan {
  values: number[];
  /** Why the axis cannot be swept as entered, in a sentence; null when it can. */
  problem: string | null;
  /** The step actually used when the requested one would exceed `maxPoints`; null if unchanged. */
  widenedStep: number | null;
}

/**
 * Turn a from/to/step request into the grid that will actually run. Reversed or zero-step
 * ranges are reported instead of silently collapsing to one value, and a range with more than
 * `maxPoints` values gets a wider step (a multiple of `granularity`) so it still covers from..to.
 */
export function planAxis(from: number, to: number, step: number, maxPoints = 25, granularity = 0): AxisPlan {
  if (![from, to, step].every(Number.isFinite)) return { values: [], problem: 'Fill in from, to and step with numbers.', widenedStep: null };
  if (to < from) return { values: [], problem: '“To” is smaller than “from”. Swap them or raise “to”.', widenedStep: null };
  if (step <= 0) return { values: [], problem: 'The step must be above zero.', widenedStep: null };
  let used = step;
  let widened: number | null = null;
  if (Math.floor((to - from) / step + 1e-9) + 1 > maxPoints) {
    const raw = (to - from) / (maxPoints - 1);
    used = granularity > 0 ? Math.ceil(raw / granularity - 1e-9) * granularity : raw;
    used = +used.toFixed(6);
    widened = used;
  }
  return { values: axisValues(from, to, used, maxPoints), problem: null, widenedStep: widened };
}

const score = (s: Stats, key: ObjectiveKey, minTrades: number) => {
  if (s.trades < minTrades) return -Infinity;
  const v = s[key];
  return Number.isFinite(v) ? v : key === 'profitFactor' ? 100 : -Infinity;
};

export async function optimize(
  bars: Bars,
  strategy: Strategy,
  opts: {
    x: Axis;
    y?: Axis | null;
    objective: ObjectiveKey;
    start: number;
    end: number;
    /** Fraction of [start,end) used for fitting; the rest is out-of-sample. */
    inSampleFraction: number;
    minTrades?: number;
    onProgress?: (done: number, total: number) => void;
    signal?: { cancelled: boolean };
  },
): Promise<OptimizeResult> {
  const cache = new SeriesCache(bars);
  const split = Math.round(opts.start + (opts.end - opts.start) * opts.inSampleFraction);
  const ys = opts.y ? opts.y.values : [null];
  const total = opts.x.values.length * ys.length;
  const cells: GridCell[] = [];
  const cellReturns: number[][] = [];
  const minTrades = opts.minTrades ?? 3;
  let done = 0;
  for (const yv of ys) {
    for (const xv of opts.x.values) {
      if (opts.signal?.cancelled) throw new Error('cancelled');
      let s = opts.x.ref.set(strategy, xv);
      if (opts.y && yv != null) s = opts.y.ref.set(s, yv);
      const r = runBacktest(bars, s, { start: opts.start, end: split, cache });
      const st = computeStats(r, bars.d);
      cells.push({ x: xv, y: yv, score: score(st, opts.objective, minTrades), stats: st });
      cellReturns.push(dailyReturns(r.equity));
      done++;
      if (done % 8 === 0) {
        opts.onProgress?.(done, total);
        await new Promise((res) => setTimeout(res, 0));
      }
    }
  }
  opts.onProgress?.(total, total);

  let best = cells[0];
  for (const c of cells) if (c.score > best.score) best = c;
  let bestStrategy = opts.x.ref.set(strategy, best.x);
  if (opts.y && best.y != null) bestStrategy = opts.y.ref.set(bestStrategy, best.y);

  // neighbourhood stability
  const xi = opts.x.values.indexOf(best.x);
  const yi = opts.y ? opts.y.values.indexOf(best.y!) : 0;
  const neighbours: number[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = xi + dx;
      const ny = yi + dy;
      if (nx < 0 || nx >= opts.x.values.length || ny < 0 || ny >= ys.length) continue;
      const c = cells[ny * opts.x.values.length + nx];
      if (Number.isFinite(c.score)) neighbours.push(c.score);
    }
  const stability =
    neighbours.length && best.score > 0 ? Math.max(0, Math.min(1, neighbours.reduce((a, b) => a + b, 0) / neighbours.length / best.score)) : 0;

  const perYear = barsPerYearOf(bars.d, opts.start, split);
  const bestIndex = cells.indexOf(best);
  const trialSharpes = cellReturns.map((r) => (sd(r) > 0 ? mean(r) / sd(r) : NaN));
  const d = deflatedSharpe(cellReturns[bestIndex], trialSharpes);
  const deflated = { dsr: d.dsr, trials: d.trials, benchmarkAnnual: d.benchmark * Math.sqrt(perYear) };
  const overfit = cells.length >= 2 ? pbo(cellReturns) : null;

  const oos = split < opts.end - 1 ? computeStats(runBacktest(bars, bestStrategy, { start: split, end: opts.end, cache }), bars.d) : null;

  return {
    cells,
    xValues: opts.x.values,
    yValues: opts.y ? opts.y.values : null,
    best,
    bestStrategy,
    inSample: best.stats,
    outOfSample: oos,
    stability,
    profitableShare: cells.filter((c) => c.stats.totalReturn > 0).length / cells.length,
    runs: total,
    deflated,
    pbo: overfit,
  };
}

export interface WalkForwardFold {
  trainStart: number;
  /** Exclusive; also the first bar of the test window. */
  trainEnd: number;
  testEnd: number;
  x: number;
  y: number | null;
  /** Objective score of the chosen setting on its training window. */
  trainScore: number;
  test: Stats;
}

export interface WalkForwardResult {
  folds: WalkForwardFold[];
  /** Daily returns of the test windows, one after another. */
  returns: number[];
  /** Statistics of the stitched test windows, which no fitting ever saw. */
  sharpe: number;
  cagr: number;
  maxDrawdown: number;
  totalReturn: number;
  runs: number;
}

/**
 * Anchored walk-forward optimization. The window is cut into `folds + 1` equal parts. For each
 * fold the grid is fitted on everything before the part and the winner is traded on that part
 * only, so every test day comes after the data its settings were chosen on. Each test window
 * starts flat. The stitched test windows estimate what re-optimizing on a schedule would have
 * delivered, which on the evaluation universe was far closer to the later held-out result than
 * the in-sample winner's own figure (VALIDATION.md).
 */
export async function walkForward(
  bars: Bars,
  strategy: Strategy,
  opts: {
    x: Axis;
    y?: Axis | null;
    objective: ObjectiveKey;
    start: number;
    end: number;
    folds?: number;
    minTrades?: number;
    onProgress?: (done: number, total: number) => void;
    signal?: { cancelled: boolean };
  },
): Promise<WalkForwardResult | null> {
  const K = opts.folds ?? 5;
  const len = opts.end - opts.start;
  if (K < 1 || len < (K + 1) * 40) return null;
  const cache = new SeriesCache(bars);
  const cut = (i: number) => opts.start + Math.round((i * len) / (K + 1));
  const ys = opts.y ? opts.y.values : [null];
  const perFold = opts.x.values.length * ys.length;
  const total = perFold * K;
  const minTrades = opts.minTrades ?? 3;
  const folds: WalkForwardFold[] = [];
  const returns: number[] = [];
  let done = 0;
  for (let k = 1; k <= K; k++) {
    const trainEnd = cut(k);
    const testEnd = cut(k + 1);
    let best: { x: number; y: number | null; score: number; s: Strategy } | null = null;
    for (const yv of ys)
      for (const xv of opts.x.values) {
        if (opts.signal?.cancelled) throw new Error('cancelled');
        let s = opts.x.ref.set(strategy, xv);
        if (opts.y && yv != null) s = opts.y.ref.set(s, yv);
        const st = computeStats(runBacktest(bars, s, { start: opts.start, end: trainEnd, cache }), bars.d);
        const sc = score(st, opts.objective, minTrades);
        if (!best || sc > best.score) best = { x: xv, y: yv, score: sc, s };
        done++;
        if (done % 8 === 0) {
          opts.onProgress?.(done, total);
          await new Promise((res) => setTimeout(res, 0));
        }
      }
    const r = runBacktest(bars, best!.s, { start: trainEnd, end: testEnd, cache });
    returns.push(...dailyReturns(r.equity));
    folds.push({ trainStart: opts.start, trainEnd, testEnd, x: best!.x, y: best!.y, trainScore: best!.score, test: computeStats(r, bars.d) });
  }
  opts.onProgress?.(total, total);
  const perYear = barsPerYearOf(bars.d, opts.start, opts.end);
  return {
    folds,
    returns,
    sharpe: sharpeOf(returns, perYear),
    cagr: cagrOf(returns, perYear),
    maxDrawdown: maxDrawdownOf(returns),
    totalReturn: returns.reduce((e, r) => e * (1 + r), 1) - 1,
    runs: total,
  };
}
