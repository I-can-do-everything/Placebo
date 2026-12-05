/**
 * The worked example on the home page: the RSI(2) template on the bundled SPY prices. Every
 * number the page prints comes from here, computed by the same engine as the app. The script in
 * scripts/landing-sample.ts writes it to sample.json, and a test checks the file still matches.
 */
import { runBacktest, type Bars } from '../core/engine';
import { computeStats, barsPerYearOf } from '../core/metrics';
import { placeboTest } from '../core/placebo';
import { TEMPLATES, tunableParams } from '../core/strategy';
import { optimize } from '../core/optimize';
import { dailyReturns, sharpeOf } from '../core/robust';
import { INDICATORS } from '../core/indicators';

export const SAMPLE = { template: 'rsi-reversion', symbol: 'SPY', runs: 500, seed: 42, initial: 10_000, every: 5, entry: [5, 10, 15, 20, 25, 30], exit: [50, 55, 60, 65, 70, 75, 80], split: 0.7 } as const;

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const iso = (d: number) => new Date(Math.floor(d) * 86400000).toISOString().slice(0, 10);

export async function computeSample(bars: Bars & { name?: string }) {
  const strategy = TEMPLATES.find((t) => t.key === SAMPLE.template)!.strategy;
  const res = runBacktest(bars, strategy, { initialCapital: SAMPLE.initial });
  const st = computeStats(res, bars.d);
  const pl = placeboTest(bars, res, strategy, { runs: SAMPLE.runs, seed: SAMPLE.seed, record: { trades: 3, every: SAMPLE.every } })!;
  const { start, end } = res;
  const perYear = barsPerYearOf(bars.d, start, end);
  const sorted = [...pl.samples].sort((a, b) => a - b);
  const keep = (i: number, n: number) => i % SAMPLE.every === 0 || i === n - 1;

  // The 2019 to 2020 window for the price plate, with the 200-day average.
  const a = bars.d.findIndex((d) => iso(d) >= '2019-01-01');
  const b = bars.d.findIndex((d) => iso(d) >= '2021-01-01');
  const sma = (i: number) => {
    let s = 0;
    for (let k = i - 199; k <= i; k++) s += bars.c[k];
    return s / 200;
  };
  const win: [string, number, number, number][] = [];
  for (let i = a; i < b; i++) win.push([iso(bars.d[i]), r4(bars.c[i]), r4(sma(i)), i - start]);

  const refs = tunableParams(strategy);
  const xr = refs.find((r) => r.id === 'entry.0.right.value')!;
  const yr = refs.find((r) => r.id === 'exit.0.right.value')!;
  const opt = await optimize(bars, strategy, {
    x: { ref: xr, values: [...SAMPLE.entry] },
    y: { ref: yr, values: [...SAMPLE.exit] },
    objective: 'sharpe',
    start,
    end,
    inSampleFraction: SAMPLE.split,
    minTrades: 5,
  });
  const brief = (s: { sharpe: number; totalReturn: number; cagr: number; maxDrawdown: number; trades: number }) => ({ sharpe: r4(s.sharpe), ret: r4(s.totalReturn), cagr: r4(s.cagr), dd: r4(s.maxDrawdown), trades: s.trades });
  const split = Math.round(start + (end - start) * SAMPLE.split);

  return {
    symbol: SAMPLE.symbol,
    name: bars.name ?? SAMPLE.symbol,
    strategy: strategy.name,
    first: iso(bars.d[start]),
    last: iso(bars.d[end - 1]),
    bars: end - start,
    indicators: INDICATORS.length,
    templates: TEMPLATES.length,
    costs: { commissionBps: strategy.costs.commissionBps, slippageBps: strategy.costs.slippageBps },
    stats: {
      totalReturn: r4(st.totalReturn),
      buyHoldReturn: r4(st.buyHoldReturn),
      cagr: r4(st.cagr),
      buyHoldCagr: r4(st.buyHoldCagr),
      maxDrawdown: r4(st.maxDrawdown),
      buyHoldMaxDrawdown: r4(st.buyHoldMaxDrawdown),
      sharpe: r4(st.sharpe),
      buyHoldSharpe: r4(sharpeOf(dailyReturns(res.benchmark), perYear)),
      sortino: r4(st.sortino),
      trades: st.trades,
      winRate: r4(st.winRate),
      exposure: r4(st.exposure),
      avgBars: r4(st.avgBars),
      pValue: r4(st.pValue),
      excessPValue: r4(st.excessPValue),
    },
    placebo: {
      actual: r4(pl.actual),
      pValue: r4(pl.pValue),
      beat: Math.round(pl.beat * pl.runs),
      atLeast: pl.samples.filter((s) => s >= pl.actual).length,
      median: r4(sorted[Math.floor(sorted.length / 2)]),
      samples: pl.samples.map(r4),
      runTrades: pl.runTrades!,
    },
    trades: res.trades.map((t) => [t.entryIndex - start, t.bars] as [number, number]),
    /** Every fifth bar of the window, and the last. */
    dates: Array.from(bars.d.slice(start, end)).filter((_, i, all) => keep(i, all.length)).map(iso),
    equity: res.equity.filter((_, i, all) => keep(i, all.length)).map((v) => r4(v / SAMPLE.initial)),
    bench: res.benchmark.filter((_, i, all) => keep(i, all.length)).map((v) => r4(v / res.benchmark[0])),
    win,
    opt: {
      split: iso(bars.d[split]),
      fitted: [iso(bars.d[start]).slice(0, 4), iso(bars.d[split - 1]).slice(0, 4)],
      cells: opt.cells.map((c) => ({ x: c.x, y: c.y!, s: Number.isFinite(c.score) ? r4(c.score) : null })),
      best: { x: opt.best.x, y: opt.best.y! },
      current: { x: xr.get(strategy), y: yr.get(strategy) },
      ins: brief(opt.inSample),
      oos: opt.outOfSample ? brief(opt.outOfSample) : null,
      /** Deflated Sharpe ratio of the fitted winner, given how many settings were tried. */
      dsr: r4(opt.deflated.dsr),
      trials: opt.deflated.trials,
      /** Probability of backtest overfitting across the grid. */
      pbo: opt.pbo ? r4(opt.pbo.pbo) : null,
    },
  };
}

export type Sample = Awaited<ReturnType<typeof computeSample>>;
