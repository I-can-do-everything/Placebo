/**
 * Breadth testing: the same rules on every market in a basket.
 *
 * An edge that shows up on one ticker and nowhere else is more likely luck, or a fit to that
 * ticker's history, than a real effect. So each symbol gets its own backtest and its own
 * placebo test, and the basket gets one combined placebo test:
 *
 *   observed = the average, across symbols, of log(1 + the strategy's compounded trade return)
 *   null     = the same average for placebo run r, for r = 1..R
 *   p        = (1 + #{r: null_r >= observed}) / (R + 1)
 *
 * Markets in a basket move together, and the same rules trade them at about the same times, so
 * their results are not independent. Methods that assume independence suffer: drawing each
 * symbol's placebos independently, or Fisher's method on the per-symbol p-values, fired on 14%
 * and 12% of no-edge baskets at p < 0.05 in development (VALIDATION.md). The combined test keeps
 * the dependence in its null instead: placebo run r of every symbol draws the same random
 * numbers (common random numbers), so on a shared calendar the placebo trades of every symbol
 * land at about the same dates, as the real ones do.
 */
import { runBacktest, type Bars } from './engine';
import { computeStats } from './metrics';
import { placeboTest } from './placebo';
import type { Strategy } from './strategy';
import { yearWindow } from './timeframe';

export { yearWindow };

export interface BreadthRow {
  symbol: string;
  name: string;
  /** Bars in the tested window, and its first and last bar times. */
  bars: number;
  from: number;
  to: number;
  trades: number;
  totalReturn: number;
  buyHoldReturn: number;
  cagr: number;
  sharpe: number;
  maxDrawdown: number;
  /** One-sided t-test of trades against holding for the same bars. */
  excessPValue: number;
  /** Placebo test with the app's usual seed and runs, so it matches the single-symbol view. */
  placeboP: number | null;
  /** Share of placebo runs the strategy beat. */
  beat: number | null;
}

export interface BreadthPart {
  row: BreadthRow;
  /** log(1 + compounded trade return) of the strategy and of each common-random-numbers placebo run. */
  actualLog: number;
  sampleLogs: Float64Array;
}

export interface BreadthOptions {
  runs: number;
  seed: number;
  startYear: number | null;
  endYear: number | null;
  initialCapital?: number;
}

export interface BreadthCombined {
  /** Symbols with at least one trade, which are the ones the combined test uses. */
  n: number;
  observed: number;
  /** Median and 95th percentile of the null average, for display. */
  nullMedian: number;
  null95: number;
  pValue: number;
  /** The combined test again without the symbol that did best against its own placebos. */
  withoutBest: { symbol: string; pValue: number } | null;
}

const log1 = (x: number) => Math.log(Math.max(1 + x, 1e-9));

/** One symbol's backtest, statistics and placebo tests. Null when the window is too short. */
export function breadthSymbol(symbol: string, name: string, bars: Bars, strategy: Strategy, opts: BreadthOptions): BreadthPart | null {
  const { start, end } = yearWindow(bars.d, opts.startYear, opts.endYear);
  if (end - start < 30) return null;
  const result = runBacktest(bars, strategy, { start, end, initialCapital: opts.initialCapital ?? 10_000 });
  const st = computeStats(result, bars.d);
  const own = placeboTest(bars, result, strategy, { runs: opts.runs, seed: opts.seed });
  const common = placeboTest(bars, result, strategy, { runs: opts.runs, seed: opts.seed, perRunSeed: true });
  const row: BreadthRow = {
    symbol,
    name,
    bars: end - start,
    from: bars.d[start],
    to: bars.d[end - 1],
    trades: result.trades.length,
    totalReturn: st.totalReturn,
    buyHoldReturn: st.buyHoldReturn,
    cagr: st.cagr,
    sharpe: st.sharpe,
    maxDrawdown: st.maxDrawdown,
    excessPValue: st.excessPValue,
    placeboP: own ? own.pValue : null,
    beat: own ? own.beat : null,
  };
  return {
    row,
    actualLog: common ? log1(common.actual) : 0,
    sampleLogs: common ? Float64Array.from(common.samples, log1) : new Float64Array(0),
  };
}

function combinedP(parts: BreadthPart[]): { observed: number; nulls: Float64Array; pValue: number } | null {
  const used = parts.filter((p) => p.sampleLogs.length > 0);
  if (!used.length) return null;
  const runs = Math.min(...used.map((p) => p.sampleLogs.length));
  const observed = used.reduce((s, p) => s + p.actualLog, 0) / used.length;
  const nulls = new Float64Array(runs);
  for (const p of used) for (let r = 0; r < runs; r++) nulls[r] += p.sampleLogs[r] / used.length;
  let atLeast = 0;
  // A tiny tolerance so float noise in the averages cannot turn a tie into a win.
  for (let r = 0; r < runs; r++) if (nulls[r] >= observed - 1e-12) atLeast++;
  return { observed, nulls, pValue: (atLeast + 1) / (runs + 1) };
}

const quantile = (xs: Float64Array, q: number) => {
  const s = Float64Array.from(xs).sort();
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN;
};

/** The basket's combined placebo test. */
export function combineBreadth(parts: BreadthPart[]): BreadthCombined | null {
  const used = parts.filter((p) => p.sampleLogs.length > 0);
  const all = combinedP(used);
  if (!all) return null;
  let withoutBest: BreadthCombined['withoutBest'] = null;
  if (used.length >= 3) {
    // "Best" is measured against the symbol's own placebos, so a volatile market does not win by size alone.
    const edge = (p: BreadthPart) => p.actualLog - quantile(p.sampleLogs, 0.5);
    const best = used.reduce((a, b) => (edge(b) > edge(a) ? b : a));
    const rest = combinedP(used.filter((p) => p !== best));
    if (rest) withoutBest = { symbol: best.row.symbol, pValue: rest.pValue };
  }
  return { n: used.length, observed: all.observed, nullMedian: quantile(all.nulls, 0.5), null95: quantile(all.nulls, 0.95), pValue: all.pValue, withoutBest };
}

/** Counts for the summary sentence. */
export function breadthCounts(rows: BreadthRow[], alpha = 0.05) {
  const traded = rows.filter((r) => r.trades > 0);
  return {
    symbols: rows.length,
    traded: traded.length,
    profitable: traded.filter((r) => r.totalReturn > 0).length,
    beatHold: traded.filter((r) => r.totalReturn > r.buyHoldReturn).length,
    passPlacebo: traded.filter((r) => r.placeboP != null && r.placeboP < alpha).length,
    /** What a basket of markets where the rules have no edge would show on average. */
    expectedByChance: traded.length * alpha,
  };
}
