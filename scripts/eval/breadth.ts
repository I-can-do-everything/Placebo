/**
 * Calibration and power of the breadth test (the same rules run on every market in a basket).
 *
 * Markets in a basket move together, and the same rules trade them on about the same days, so
 * their results are correlated. This script measures how often each way of combining per-symbol
 * results fires on baskets where the rules have no edge, and how often it detects a planted edge.
 *
 *   combined-common       the app's combined placebo test: the average log growth across the
 *                         basket against the same average for placebo run r, where run r of
 *                         every symbol draws the same random numbers
 *   combined-independent  the same average, but each symbol's placebos drawn independently
 *   count-binomial        "k of n symbols pass at p < 0.05", judged against a binomial(n, 0.05)
 *   fisher                Fisher's method on the per-symbol placebo p-values
 *
 * Null scenarios, on baskets of 8 tickers on a shared calendar (crypto left out so the days line up):
 *   coin-shared       one coin-flip entry and exit signal shared by every symbol, on real prices
 *   rules-joint       a random indicator rule on histories shuffled with one permutation of days
 *                     for the whole basket, which keeps the markets' co-movement and removes any
 *                     time-series edge
 * Power: coin flips with a planted foresight edge on every symbol (see synthetic.ts).
 *
 *   npx tsx scripts/eval/breadth.ts [--quick] [--dev]
 *
 * The choice between combined-common and combined-independent is made on the development
 * tickers (--dev); the held-out tickers give the reported figures.
 */
import type { Bars } from '../../src/core/engine';
import { breadthSymbol, combineBreadth, type BreadthPart } from '../../src/core/breadth';
import { placeboTest } from '../../src/core/placebo';
import { runBacktest } from '../../src/core/engine';
import { TEMPLATES, type Strategy } from '../../src/core/strategy';
import { loadCached, log, quick, rng, writeResult } from './common';
import { coinVolume, informedVolume, shuffleBars } from './synthetic';
import { DEV, HELD_OUT, UNIVERSE } from './universe';

const dev = process.argv.includes('--dev');
const crypto = new Set(UNIVERSE.filter((u) => u.k === 'Crypto').map((u) => u.s));
const tickers = (dev ? DEV : HELD_OUT).filter((s) => !crypto.has(s));
const RUNS = quick ? 100 : 500;
const BASKET = 8;
const NULL_TRIALS = quick ? 12 : 300;
const POWER_TRIALS = quick ? 6 : 100;
const EDGES = [0.1, 0.2];
const ALPHA = 0.05;
const R = rng(dev ? 303 : 404);
const uni = (a: number, b: number) => a + (b - a) * R();
const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];

const all = new Map<string, Bars>();
for (const s of tickers) {
  const b = loadCached(s);
  if (b) all.set(s, b);
}

/** The basket's bars restricted to the days every member traded. */
function aligned(symbols: string[]): Map<string, Bars> {
  let keep = new Set(all.get(symbols[0])!.d);
  for (const s of symbols.slice(1)) {
    const d = new Set(all.get(s)!.d);
    keep = new Set([...keep].filter((x) => d.has(x)));
  }
  const out = new Map<string, Bars>();
  for (const s of symbols) {
    const b = all.get(s)!;
    const o: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
    for (let i = 0; i < b.d.length; i++)
      if (keep.has(b.d[i])) for (const k of ['d', 'o', 'h', 'l', 'c', 'v'] as const) o[k].push(b[k][i]);
    out.set(s, o);
  }
  return out;
}

function sample<T>(a: T[], n: number): T[] {
  const c = a.slice();
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(R() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c.slice(0, n);
}

const vol = (op: 'lt' | 'gt', x: number) => ({ left: { type: 'price' as const, field: 'volume' as const }, op, right: { type: 'number' as const, value: x } });

function coinStrategy(): Strategy {
  return {
    name: 'coin',
    side: R() < 0.75 ? 'long' : 'short',
    entry: { logic: 'all', rules: [vol('lt', uni(0.01, 0.08))] },
    exit: { logic: 'any', rules: [vol('gt', 1 - uni(0.03, 0.3))] },
    risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: R() < 0.5 ? Math.round(uni(3, 30)) : null },
    sizePct: 100,
    costs: { commissionBps: 1, slippageBps: 2 },
  };
}

function randomRule(): Strategy {
  const s = structuredClone(pick(TEMPLATES).strategy);
  for (const g of [s.entry, s.exit])
    for (const c of g.rules)
      for (const o of [c.left, c.right]) if (o.type === 'indicator') o.params = o.params.map((p) => (p >= 1 ? Math.max(2, Math.round(p * uni(0.5, 1.6))) : p));
  if (R() < 0.2) s.side = 'short';
  return s;
}

const chi2Sf = (x: number, k: number) => {
  // survival function of chi-square with 2k degrees of freedom
  let term = 1;
  let sum = 1;
  for (let i = 1; i < k; i++) {
    term *= x / 2 / i;
    sum += term;
  }
  return Math.exp(-x / 2) * sum;
};
const binomTail = (k: number, n: number, p: number) => {
  let s = 0;
  for (let i = k; i <= n; i++) {
    let c = 1;
    for (let j = 0; j < i; j++) c = (c * (n - j)) / (j + 1);
    s += c * p ** i * (1 - p) ** (n - i);
  }
  return s;
};

interface Trial {
  scenario: string;
  n: number;
  p: Record<string, number>;
  /** Per-symbol placebo p of the basket's first member, for the one-market comparison. */
  single: number;
}

function evaluate(scenario: string, basket: Map<string, Bars>, strategyFor: (s: string) => Strategy): Trial | null {
  const seed = Math.floor(R() * 1e9);
  const parts: BreadthPart[] = [];
  const indep: { actual: number; samples: number[] }[] = [];
  let k = 0;
  for (const [sym, bars] of basket) {
    const s = strategyFor(sym);
    const part = breadthSymbol(sym, sym, bars, s, { runs: RUNS, seed, startYear: null, endYear: null });
    k++;
    if (!part || part.row.trades === 0) continue;
    parts.push(part);
    const r = runBacktest(bars, s);
    const own = placeboTest(bars, r, s, { runs: RUNS, seed: seed + 7919 * k });
    if (own) indep.push({ actual: Math.log(Math.max(1 + own.actual, 1e-9)), samples: own.samples.map((x) => Math.log(Math.max(1 + x, 1e-9))) });
  }
  if (parts.length < 3) return null;
  const comb = combineBreadth(parts)!;
  const obs = indep.reduce((s, x) => s + x.actual, 0) / indep.length;
  let atLeast = 0;
  for (let r = 0; r < RUNS; r++) if (indep.reduce((s, x) => s + x.samples[r], 0) / indep.length >= obs - 1e-12) atLeast++;
  const ps = parts.map((p) => p.row.placeboP ?? 1);
  const hits = ps.filter((p) => p < ALPHA).length;
  return {
    scenario,
    n: parts.length,
    single: parts[0].row.placeboP ?? 1,
    p: {
      'combined-common': comb.pValue,
      'combined-independent': (atLeast + 1) / (RUNS + 1),
      'count-binomial': binomTail(hits, parts.length, ALPHA),
      fisher: chi2Sf(-2 * ps.reduce((s, p) => s + Math.log(p), 0), parts.length),
    },
  };
}

const trials: Trial[] = [];
const t0 = Date.now();
const pool = [...all.keys()];
for (let i = 0; i < NULL_TRIALS; i++) {
  const basket = aligned(sample(pool, BASKET));
  // 1. one shared coin flip for every symbol, on the real prices
  const coinSeed = Math.floor(R() * 1e9);
  const s1 = coinStrategy();
  const coin = new Map([...basket].map(([k, b]) => [k, coinVolume(b, rng(coinSeed))]));
  const a = evaluate('coin-shared', coin, () => s1);
  if (a) trials.push(a);
  // 2. an indicator rule on histories shuffled with the same permutation of days
  const shufSeed = Math.floor(R() * 1e9);
  const s2 = randomRule();
  const joint = new Map([...basket].map(([k, b]) => [k, shuffleBars(b, rng(shufSeed))]));
  const b = evaluate('rules-joint', joint, () => s2);
  if (b) trials.push(b);
  if (i % 10 === 9) log(`null baskets: ${i + 1}/${NULL_TRIALS}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
for (const edge of EDGES) {
  for (let i = 0; i < POWER_TRIALS; i++) {
    const basket = aligned(sample(pool, BASKET));
    const hold = Math.round(uni(3, 15));
    const s: Strategy = {
      name: 'informed',
      side: 'long',
      entry: { logic: 'all', rules: [vol('lt', 0.5)] },
      exit: { logic: 'any', rules: [] },
      risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: hold },
      sizePct: 100,
      costs: { commissionBps: 1, slippageBps: 2 },
    };
    const q = uni(0.01, 0.04);
    const planted = new Map([...basket].map(([k, b]) => [k, informedVolume(b, R, q, edge, hold, 1)]));
    const t = evaluate(`edge-${edge}`, planted, () => s);
    if (t) trials.push(t);
  }
  log(`edge ${edge} done, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

const METHODS = ['combined-common', 'combined-independent', 'count-binomial', 'fisher'] as const;
const rate = (xs: Trial[], f: (t: Trial) => number) => {
  const n = xs.length;
  const k = xs.filter((t) => f(t) < ALPHA).length;
  const p = n ? k / n : NaN;
  return { rate: p, n, moe: n ? 1.96 * Math.sqrt((p * (1 - p)) / n) : NaN };
};
const scenarios = ['coin-shared', 'rules-joint', ...EDGES.map((e) => `edge-${e}`)];
const table = scenarios.map((sc) => {
  const xs = trials.filter((t) => t.scenario === sc);
  return {
    scenario: sc,
    baskets: xs.length,
    meanSymbols: xs.length ? xs.reduce((s, t) => s + t.n, 0) / xs.length : 0,
    single: rate(xs, (t) => t.single),
    ...Object.fromEntries(METHODS.map((m) => [m, rate(xs, (t) => t.p[m])])),
  };
});
const nullXs = trials.filter((t) => !t.scenario.startsWith('edge'));
const pooled = Object.fromEntries(METHODS.map((m) => [m, rate(nullXs, (t) => t.p[m])]));
for (const row of table) log(row.scenario, JSON.stringify(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'object' ? +(v as { rate: number }).rate.toFixed(3) : v]))));
log('pooled null', JSON.stringify(Object.fromEntries(Object.entries(pooled).map(([k, v]) => [k, +v.rate.toFixed(3)]))));

writeResult(dev ? 'breadth-dev' : 'breadth', {
  split: dev ? 'dev' : 'held-out',
  tickers: tickers.length,
  basketSize: BASKET,
  runs: RUNS,
  alpha: ALPHA,
  quick,
  table,
  pooledNull: pooled,
});
