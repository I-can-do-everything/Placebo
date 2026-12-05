/**
 * Grid-search optimizer with walk-forward style validation.
 * Parameters are fitted on the in-sample window only; the winner is then
 * evaluated on the untouched out-of-sample window, which is the number that matters.
 */
import { runBacktest, type Bars } from './engine';
import { computeStats, type ObjectiveKey, type Stats } from './metrics';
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
  };
}
