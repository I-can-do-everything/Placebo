/**
 * Candidate replacements for the placebo test, evaluated by calibration.ts and NOT shipped.
 *
 * Both place random entries and leave every trade through the strategy's own exit rules, stops,
 * targets and time limit (instead of reusing the strategy's holding periods, as the shipped test
 * does). "exitsDrift" also scores each run beyond the market's drift. They were chosen on the
 * development tickers, where they looked better calibrated for take-profit exits, but on the
 * held-out tickers they did not beat the shipped test (VALIDATION.md), so the app keeps it.
 */
import type { BacktestResult, Bars } from '../../src/core/engine';
import { evalGroup, SeriesCache, type Strategy } from '../../src/core/strategy';
import { rng } from '../../src/core/stats';
import type { PlaceboResult } from '../../src/core/placebo';

/**
 * Plays one trade the way the engine would: fill at the open of `entry`, then intrabar stops and
 * targets (stop first, gaps fill at the open), then the exit rules and time limit on each close
 * with the fill at the next open. A trade still open at `end` is closed at the last close.
 * Returns the exit bar and the return on the capital committed, after costs, as the engine does.
 */
export function simulateTrade(
  bars: Bars,
  cache: SeriesCache,
  strategy: Strategy,
  entry: number,
  end: number,
): { exit: number; ret: number } {
  const dir = strategy.side === 'long' ? 1 : -1;
  const slip = strategy.costs.slippageBps / 10_000;
  const comm = strategy.costs.commissionBps / 10_000;
  const { stopLossPct, takeProfitPct, trailingStopPct, maxBars } = strategy.risk;
  const px = bars.o[entry] * (1 + dir * slip);
  const ret = (raw: number, withSlip = true) => {
    const x = withSlip ? raw * (1 - dir * slip) : raw;
    const r = x / px;
    return dir === 1 ? (1 - comm) * (1 - comm) * r - 1 : (1 - comm) * (2 - r - comm * r) - 1;
  };
  let extreme = px;
  for (let t = entry; t < end; t++) {
    const o = bars.o[t];
    const h = bars.h[t];
    const l = bars.l[t];
    let stop = NaN;
    if (stopLossPct != null) stop = px * (1 - (dir * stopLossPct) / 100);
    if (trailingStopPct != null) {
      const trail = extreme * (1 - (dir * trailingStopPct) / 100);
      if (Number.isNaN(stop) || (dir === 1 ? trail > stop : trail < stop)) stop = trail;
    }
    const target = takeProfitPct != null ? px * (1 + (dir * takeProfitPct) / 100) : NaN;
    if (!Number.isNaN(stop) && (dir === 1 ? l <= stop : h >= stop)) return { exit: t, ret: ret((dir === 1 ? o <= stop : o >= stop) ? o : stop) };
    if (!Number.isNaN(target) && (dir === 1 ? h >= target : l <= target)) return { exit: t, ret: ret((dir === 1 ? o >= target : o <= target) ? o : target) };
    extreme = dir === 1 ? Math.max(extreme, h) : Math.min(extreme, l);
    if (t < end - 1) {
      const timeUp = maxBars != null && t - entry + 1 >= maxBars;
      if (timeUp || evalGroup(cache, strategy.exit, t)) return { exit: t + 1, ret: ret(bars.o[t + 1]) };
    }
  }
  return { exit: end - 1, ret: ret(bars.c[end - 1], false) };
}

/**
 * Runs a candidate placebo test.
 *
 * Each placebo run enters at random dates and leaves every trade exactly as the strategy would,
 * through its exit rules, stops, targets and time limit, with the same side, size and costs. The
 * waiting times between the strategy's own trades are shuffled to place the entries, so a run
 * makes about as many trades as the strategy did, and never more.
 *
 * Runs and strategy are scored the same way: the summed log growth of their trades minus what
 * holding the market for the same number of days would have given (the window's average daily
 * move, with the sign of the trade). Without that adjustment a rule whose trades simply last
 * longer than random ones collects more of a rising market's drift and looks skilful when it is
 * not; on shuffled price histories, where no rule can have an edge, that pushed the false-alarm
 * rate at p < 0.05 to 7.7% on the development tickers. `adjustForDrift: false` keeps the plain
 * compounded return ("exits").
 *
 * `actual` and `samples` are reported as returns beyond the market (expm1 of the score).
 */
export function placeboCandidate(
  bars: Bars,
  result: BacktestResult,
  strategy: Strategy,
  opts: { runs?: number; seed?: number; cache?: SeriesCache; adjustForDrift?: boolean } = {},
): PlaceboResult | null {
  const trades = result.trades;
  const n = trades.length;
  if (n === 0) return null;
  const runs = opts.runs ?? 500;
  const rand = rng(opts.seed ?? 1);
  const size = Math.min(Math.max(strategy.sizePct, 1), 100) / 100;
  const start = result.start;
  const end = result.end; // exclusive
  if (end - start < 3) return null;
  const cache = opts.cache ?? new SeriesCache(bars);
  const dir = strategy.side === 'long' ? 1 : -1;
  const adjust = opts.adjustForDrift ?? true;
  const drift = adjust ? Math.log(bars.o[end - 1] / bars.o[start]) / (end - 1 - start) : 0;
  const score = (logGrowth: number, barsIn: number) => Math.expm1(logGrowth - dir * size * drift * barsIn);

  const actual = score(
    trades.reduce((s, t) => s + Math.log1p(size * t.returnPct), 0),
    trades.reduce((s, t) => s + t.bars, 0),
  );
  // Waiting times: before the first entry (the first possible entry is start + 1) and after each
  // exit (the earliest re-entry is the bar after the exit). The wait after the last trade is in
  // the pool too, so a run can leave the same amount of time unused, wherever it falls.
  const gaps: number[] = [];
  let prev = start;
  for (const t of trades) {
    gaps.push(Math.max(0, t.entryIndex - prev - 1));
    prev = t.exitIndex;
  }
  gaps.push(Math.max(0, end - 1 - prev - 1));

  const samples: number[] = [];
  for (let r = 0; r < runs; r++) {
    for (let i = gaps.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [gaps[i], gaps[j]] = [gaps[j], gaps[i]];
    }
    let lg = 0;
    let inMarket = 0;
    let pos = start;
    for (let i = 0; i < n; i++) {
      const e = pos + 1 + gaps[i];
      if (e >= end - 1) break;
      const tr = simulateTrade(bars, cache, strategy, e, end);
      lg += Math.log1p(size * tr.ret);
      inMarket += tr.exit - e;
      pos = tr.exit;
    }
    samples.push(score(lg, inMarket));
  }
  const atLeast = samples.filter((s) => s >= actual).length;
  return { actual, samples, beat: samples.filter((s) => s < actual).length / runs, pValue: (atLeast + 1) / (runs + 1), runs, trades: n };
}
