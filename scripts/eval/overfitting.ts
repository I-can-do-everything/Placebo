/**
 * Do the overfitting-aware statistics help? This script checks each one before the app shows it:
 *
 *  A. Bootstrap ranges: coverage of the 90% ranges for Sharpe and CAGR on simulated returns with
 *     known true values, for single-day and block resampling.
 *  B. Deflated Sharpe ratio and PBO under the null: grid searches on shuffled, zero-drift price
 *     histories, where no setting has a true edge.
 *  C. On real data: grid searches on the first 70% of each held-out ticker's history, compared
 *     with what the chosen setting did on the last 30%, which no step ever saw.
 *
 *   npx tsx scripts/eval/overfitting.ts [--quick] [--dev]
 */
import { runBacktest, type Bars } from '../../src/core/engine';
import { computeStats } from '../../src/core/metrics';
import { optimize, walkForward, type Axis } from '../../src/core/optimize';
import { bootstrap, cagrOf, dailyReturns, maxDrawdownOf, probabilisticSharpe, sharpeOf } from '../../src/core/robust';
import { mean } from '../../src/core/stats';
import { SeriesCache, TEMPLATES, tunableParams, type Strategy } from '../../src/core/strategy';
import { loadCached, log, quick, rng, writeResult } from './common';
import { shuffleBars } from './synthetic';
import { DEV, HELD_OUT } from './universe';

const dev = process.argv.includes('--dev');
const R = rng(dev ? 11 : 22);

// ---------------------------------------------------------------------------
// A. Bootstrap coverage on simulated returns
// ---------------------------------------------------------------------------
function gauss() {
  let u = 0;
  while (u === 0) u = R();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R());
}
/** Student t with 5 degrees of freedom, scaled to unit variance. */
function t5() {
  let c = 0;
  for (let i = 0; i < 5; i++) c += gauss() ** 2;
  return (gauss() / Math.sqrt(c / 5)) * Math.sqrt(3 / 5);
}

type Process = { name: string; label: string; gen: (n: number) => number[] };
const MU = 0.0004;
const PROCESSES: Process[] = [
  { name: 'iid', label: 'Independent normal days', gen: (n) => Array.from({ length: n }, () => MU + 0.012 * gauss()) },
  {
    name: 'garch',
    label: 'GARCH(1,1), fat tails (index-like)',
    gen: (n) => {
      const w = 0.000002, a = 0.09, b = 0.89; // prettier-ignore
      let v = w / (1 - a - b);
      const out: number[] = [];
      for (let i = 0; i < n + 250; i++) {
        const e = Math.sqrt(v) * t5();
        if (i >= 250) out.push(MU + e);
        v = w + a * e * e + b * v;
      }
      return out;
    },
  },
  {
    name: 'ar1',
    label: 'GARCH days with momentum (each day carries 15% of the last)',
    gen: (n) => {
      const g = PROCESSES[1].gen(n);
      let prev = 0;
      return g.map((r) => (prev = MU + 0.15 * (prev - MU) + (r - MU)));
    },
  },
  {
    name: 'strategy',
    label: 'GARCH days, in the market about half the time',
    gen: (n) => {
      const g = PROCESSES[1].gen(n);
      let inMkt = R() < 0.5;
      return g.map((r) => {
        if (R() < 0.03) inMkt = !inMkt;
        return inMkt ? r : 0;
      });
    },
  },
];

function bootstrapCoverage() {
  const reps = quick ? 30 : dev ? 150 : 300;
  const B = quick ? 200 : 400;
  const lengths = [1, 5, 20, 50];
  const out: Record<string, unknown>[] = [];
  for (const p of PROCESSES) {
    // the true values, from one very long simulation
    const big = p.gen(quick ? 200_000 : 2_000_000);
    const trueSharpe = sharpeOf(big, 252);
    const trueCagr = cagrOf(big, 252);
    for (const n of [1260, 2520]) {
      const hits: Record<number, { sh: number; cg: number; dd: number; widthSh: number }> = {};
      for (const L of lengths) hits[L] = { sh: 0, cg: 0, dd: 0, widthSh: 0 };
      for (let k = 0; k < reps; k++) {
        const x = p.gen(n);
        const fresh = maxDrawdownOf(p.gen(n));
        for (const L of lengths) {
          const b = bootstrap(x, 252, { samples: B, blockLength: L, level: 0.9, seed: Math.floor(R() * 1e9) })!;
          if (trueSharpe >= b.sharpe.lo && trueSharpe <= b.sharpe.hi) hits[L].sh++;
          if (trueCagr >= b.cagr.lo && trueCagr <= b.cagr.hi) hits[L].cg++;
          if (fresh >= b.maxDrawdown.lo && fresh <= b.maxDrawdown.hi) hits[L].dd++;
          hits[L].widthSh += b.sharpe.hi - b.sharpe.lo;
        }
      }
      for (const L of lengths)
        out.push({ process: p.name, label: p.label, days: n, blockLength: L, sharpe: hits[L].sh / reps, cagr: hits[L].cg / reps, maxDrawdown: hits[L].dd / reps, sharpeWidth: hits[L].widthSh / reps, reps, trueSharpe, trueCagr });
      log(`bootstrap ${p.name} ${n}: ${lengths.map((L) => `L${L} ${(hits[L].sh / reps).toFixed(2)}/${(hits[L].cg / reps).toFixed(2)}/${(hits[L].dd / reps).toFixed(2)}`).join('  ')}`);
    }
  }
  return { reps, samplesPerRep: B, level: 0.9, rows: out };
}

// ---------------------------------------------------------------------------
// Grid searches
// ---------------------------------------------------------------------------
const GRIDS: { key: string; params: [number, number]; x: number[]; y: number[] }[] = [
  { key: 'golden-cross', params: [0, 1], x: [20, 30, 40, 50, 60, 70, 80], y: [100, 125, 150, 175, 200, 225, 250] },
  { key: 'rsi-reversion', params: [0, 2], x: [2, 3, 4, 5, 6, 7, 8], y: [5, 10, 15, 20, 25, 30, 35] },
  { key: 'macd-trend', params: [0, 1], x: [6, 8, 10, 12, 14, 16, 18], y: [20, 23, 26, 29, 32, 35, 38] },
  { key: 'bollinger-dip', params: [0, 1], x: [10, 15, 20, 25, 30, 35, 40], y: [1.5, 1.75, 2, 2.25, 2.5, 2.75, 3] },
  { key: 'donchian-turtle', params: [0, 1], x: [20, 30, 40, 50, 60, 70, 80], y: [10, 15, 20, 25, 30, 35, 40] },
  { key: 'supertrend', params: [0, 1], x: [5, 7, 10, 12, 15, 17, 20], y: [1.5, 2, 2.5, 3, 3.5, 4, 4.5] },
  { key: 'adx-ema', params: [0, 1], x: [10, 13, 16, 20, 24, 27, 30], y: [40, 50, 60, 70, 80, 90, 100] },
];

function axes(s: Strategy, g: (typeof GRIDS)[number]): { x: Axis; y: Axis } {
  const refs = tunableParams(s);
  return { x: { ref: refs[g.params[0]], values: g.x }, y: { ref: refs[g.params[1]], values: g.y } };
}

interface Case {
  ticker: string;
  template: string;
  isSharpe: number;
  psr: number;
  dsr: number;
  pbo: number;
  wfSharpe: number;
  holdoutSharpe: number;
  /** Relative rank of the chosen setting among all settings on the holdout (0 worst, 1 best). */
  holdoutRank: number;
  holdoutMedianSharpe: number;
}

async function study(bars: Bars, ticker: string, withHoldout: boolean): Promise<Case[]> {
  const cases: Case[] = [];
  const n = bars.c.length;
  const split = Math.round(n * 0.7);
  const isEnd = withHoldout ? split : n;
  for (const g of GRIDS) {
    const s = structuredClone(TEMPLATES.find((t) => t.key === g.key)!.strategy);
    const { x, y } = axes(s, g);
    const res = await optimize(bars, s, { x, y, objective: 'sharpe', start: 0, end: isEnd, inSampleFraction: 1, minTrades: 5 });
    if (!Number.isFinite(res.best.score)) continue;
    const bestRun = runBacktest(bars, res.bestStrategy, { start: 0, end: isEnd });
    const psr = probabilisticSharpe(dailyReturns(bestRun.equity));
    let wfSharpe = NaN;
    let holdoutSharpe = NaN;
    let holdoutRank = NaN;
    let holdoutMedianSharpe = NaN;
    if (withHoldout) {
      const wf = await walkForward(bars, s, { x, y, objective: 'sharpe', start: 0, end: isEnd, folds: 5, minTrades: 5 });
      wfSharpe = wf ? wf.sharpe : NaN;
      const cache = new SeriesCache(bars);
      const all: number[] = [];
      let mine = NaN;
      for (const yv of y.values)
        for (const xv of x.values) {
          const st = computeStats(runBacktest(bars, y.ref.set(x.ref.set(s, xv), yv), { start: split, end: n, cache }), bars.d);
          all.push(st.sharpe);
          if (xv === res.best.x && yv === res.best.y) mine = st.sharpe;
        }
      holdoutSharpe = mine;
      holdoutRank = all.filter((v) => v < mine).length / (all.length - 1);
      const sorted = [...all].sort((a, b) => a - b);
      holdoutMedianSharpe = sorted[Math.floor(sorted.length / 2)];
    }
    cases.push({ ticker, template: g.key, isSharpe: res.inSample.sharpe, psr, dsr: res.deflated.dsr, pbo: res.pbo?.pbo ?? NaN, wfSharpe, holdoutSharpe, holdoutRank, holdoutMedianSharpe });
  }
  return cases;
}

const share = (xs: boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : NaN);
const fin = (xs: number[]) => xs.filter(Number.isFinite);
function spearman(a: number[], b: number[]) {
  const rank = (v: number[]) => {
    const idx = v.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array<number>(v.length);
    idx.forEach(([, i], k) => (r[i] = k));
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0, da = 0, db = 0; // prettier-ignore
  for (let i = 0; i < a.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

async function main() {
  const tickers = (dev ? DEV : HELD_OUT).slice(0, quick ? 4 : undefined);
  const boot = bootstrapCoverage();

  // B. null: shuffled zero-drift histories
  const nullCases: Case[] = [];
  for (const sym of tickers) {
    const raw = loadCached(sym);
    if (!raw) continue;
    nullCases.push(...(await study(shuffleBars(raw, R, { zeroDrift: true }), sym, false)));
    log(`null ${sym}: ${nullCases.length} grid searches`);
  }
  // C. real data with a held-out final 30%
  const real: Case[] = [];
  for (const sym of tickers) {
    const raw = loadCached(sym);
    if (!raw) continue;
    real.push(...(await study(raw, sym, true)));
    log(`real ${sym}: ${real.length} grid searches`);
  }

  const ok = real.filter((c) => Number.isFinite(c.holdoutSharpe));
  const group = (sel: Case[]) => ({
    n: sel.length,
    meanHoldoutSharpe: mean(sel.map((c) => c.holdoutSharpe)),
    holdoutPositive: share(sel.map((c) => c.holdoutSharpe > 0)),
    meanInSampleSharpe: mean(sel.map((c) => c.isSharpe)),
  });
  const err = (pred: (c: Case) => number) => {
    const v = ok.filter((c) => Number.isFinite(pred(c)));
    return { n: v.length, bias: mean(v.map((c) => pred(c) - c.holdoutSharpe)), mae: mean(v.map((c) => Math.abs(pred(c) - c.holdoutSharpe))), spearman: spearman(v.map(pred), v.map((c) => c.holdoutSharpe)) };
  };
  const withPbo = ok.filter((c) => Number.isFinite(c.pbo));
  const result = {
    generated: new Date().toISOString().slice(0, 10),
    split: dev ? 'development tickers' : 'held-out tickers',
    tickers,
    grid: '7 by 7 settings per template, 7 templates, objective Sharpe ratio, at least 5 trades',
    bootstrap: boot,
    nullSearch: {
      n: nullCases.length,
      naivePsrAbove95: share(nullCases.map((c) => c.psr > 0.95)),
      dsrAbove95: share(nullCases.map((c) => c.dsr > 0.95)),
      meanBestSharpe: mean(nullCases.map((c) => c.isSharpe)),
      meanPbo: mean(fin(nullCases.map((c) => c.pbo))),
      pboAbove50: share(fin(nullCases.map((c) => c.pbo)).map((p) => p >= 0.5)),
    },
    realSearch: {
      n: ok.length,
      overall: group(ok),
      naivePsr: { above: group(ok.filter((c) => c.psr > 0.95)), below: group(ok.filter((c) => !(c.psr > 0.95))) },
      dsr: { above: group(ok.filter((c) => c.dsr > 0.95)), below: group(ok.filter((c) => !(c.dsr > 0.95))) },
      predictHoldoutSharpe: { inSampleWinner: err((c) => c.isSharpe), walkForward: err((c) => c.wfSharpe) },
      pbo: {
        n: withPbo.length,
        meanPbo: mean(withPbo.map((c) => c.pbo)),
        high: { n: withPbo.filter((c) => c.pbo >= 0.5).length, winnerBelowMedian: share(withPbo.filter((c) => c.pbo >= 0.5).map((c) => c.holdoutRank < 0.5)), meanRank: mean(withPbo.filter((c) => c.pbo >= 0.5).map((c) => c.holdoutRank)) },
        low: { n: withPbo.filter((c) => c.pbo < 0.5).length, winnerBelowMedian: share(withPbo.filter((c) => c.pbo < 0.5).map((c) => c.holdoutRank < 0.5)), meanRank: mean(withPbo.filter((c) => c.pbo < 0.5).map((c) => c.holdoutRank)) },
        spearmanPboVsRank: spearman(withPbo.map((c) => c.pbo), withPbo.map((c) => c.holdoutRank)),
      },
    },
  };
  writeResult(dev ? 'overfitting-dev' : 'overfitting', result);
  log(JSON.stringify({ nullSearch: result.nullSearch, realSearch: result.realSearch }, null, 1));
}

await main();
