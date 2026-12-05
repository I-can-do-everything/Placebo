/**
 * Calibration and power of the placebo test (and, for comparison, the t-test).
 *
 * A well-calibrated test flags about 5% of strategies with no edge at p < 0.05. This script runs
 * thousands of no-edge strategies on the 70-ticker universe and counts how often each test
 * fires, then measures how often it detects strategies with a planted edge of known size.
 *
 *   npx tsx scripts/eval/calibration.ts [--quick] [--dev]
 *
 * --dev runs the development tickers (used to choose between placebo variants); without it the
 * held-out tickers are used, which is what VALIDATION.md reports.
 */
import { runBacktest, type Bars } from '../../src/core/engine';
import { computeStats } from '../../src/core/metrics';
import { placeboTest } from '../../src/core/placebo';
import { placeboCandidate } from './placebo-candidates';
import { SeriesCache, TEMPLATES, type Strategy } from '../../src/core/strategy';
import { loadCached, log, quick, rng, writeResult } from './common';
import { coinVolume, informedVolume, shuffleBars } from './synthetic';
import { DEV, HELD_OUT } from './universe';

const dev = process.argv.includes('--dev');
const tickers = (dev ? DEV : HELD_OUT).slice(0, quick ? 6 : undefined);
const RUNS = quick ? 100 : 500;
const PER_TICKER = quick ? 4 : 20;
const MIN_TRADES = 20; // the app only judges strategies with at least this many trades
/**
 * shipped: the app's test (the strategy's holding periods, shuffled, at random dates).
 * exits: candidate, random entries that leave through the strategy's own exits.
 * exitsDrift: candidate, the same scored beyond the market's drift.
 */
const METHODS = ['shipped', 'exits', 'exitsDrift'] as const;

const R = rng(dev ? 101 : 202);
const pick = <T>(a: T[]) => a[Math.floor(R() * a.length)];
const uni = (a: number, b: number) => a + (b - a) * R();

type Risk = Strategy['risk'];
const RISKS: (() => Risk)[] = [
  () => ({ stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: null }),
  () => ({ stopLossPct: +uni(2, 10).toFixed(1), takeProfitPct: null, trailingStopPct: null, maxBars: null }),
  () => ({ stopLossPct: null, takeProfitPct: +uni(2, 10).toFixed(1), trailingStopPct: null, maxBars: null }),
  () => ({ stopLossPct: +uni(2, 8).toFixed(1), takeProfitPct: +uni(2, 12).toFixed(1), trailingStopPct: null, maxBars: null }),
  () => ({ stopLossPct: null, takeProfitPct: null, trailingStopPct: +uni(3, 12).toFixed(1), maxBars: null }),
  () => ({ stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: Math.round(uni(2, 30)) }),
];

const vol = (op: 'lt' | 'gt', x: number) => ({ left: { type: 'price' as const, field: 'volume' as const }, op, right: { type: 'number' as const, value: x } });

function coinStrategy(): Strategy {
  const q = uni(0.01, 0.08);
  return {
    name: 'coin',
    side: R() < 0.75 ? 'long' : 'short',
    entry: { logic: 'all', rules: [vol('lt', q)] },
    exit: { logic: 'any', rules: [vol('gt', 1 - uni(0.03, 0.3))] },
    risk: pick(RISKS)(),
    sizePct: 100,
    costs: { commissionBps: 1, slippageBps: 2 },
  };
}

/** A template with its periods and thresholds moved at random, and a random risk setting. */
function randomRule(): Strategy {
  const s = structuredClone(pick(TEMPLATES).strategy);
  for (const g of [s.entry, s.exit])
    for (const c of g.rules)
      for (const o of [c.left, c.right]) {
        if (o.type === 'indicator') o.params = o.params.map((p) => (p >= 1 ? Math.max(2, Math.round(p * uni(0.5, 1.6))) : p));
      }
  // keep linked indicators linked (crossovers compare like with like)
  s.risk = R() < 0.5 ? s.risk : pick(RISKS)();
  if (R() < 0.2) s.side = 'short';
  return s;
}

interface Row {
  scenario: string;
  ticker: string;
  trades: number;
  risk: string;
  p: Record<string, number>;
  tP: number;
  tExcessP: number;
}

function riskLabel(r: Risk) {
  const parts = [r.stopLossPct != null && 'stop', r.takeProfitPct != null && 'target', r.trailingStopPct != null && 'trailing', r.maxBars != null && 'time'].filter(Boolean);
  return parts.length ? parts.join('+') : 'rules only';
}

function test(scenario: string, ticker: string, bars: Bars, s: Strategy, methods: readonly string[] = METHODS): Row | null {
  const cache = new SeriesCache(bars);
  const r = runBacktest(bars, s, { cache });
  if (r.trades.length < 2) return null;
  const st = computeStats(r, bars.d);
  const p: Record<string, number> = {};
  for (const m of methods) {
    const seed = Math.floor(R() * 1e9);
    const res = m === 'shipped' ? placeboTest(bars, r, s, { runs: RUNS, seed }) : placeboCandidate(bars, r, s, { runs: RUNS, seed, cache, adjustForDrift: m === 'exitsDrift' });
    p[m] = res ? res.pValue : NaN;
  }
  return { scenario, ticker, trades: r.trades.length, risk: riskLabel(s.risk), p, tP: st.pValue, tExcessP: st.excessPValue };
}

const rows: Row[] = [];
const t0 = Date.now();
for (const sym of tickers) {
  const raw = loadCached(sym);
  if (!raw) continue;
  for (let k = 0; k < PER_TICKER; k++) {
    // 1. coin-flip entries and exits on the real prices
    const a = test('coin-real', sym, coinVolume(raw, R), coinStrategy());
    if (a) rows.push(a);
    // 2. real indicator rules on a shuffled history of the same ticker
    const b = test('rules-shuffled', sym, shuffleBars(raw, R), randomRule());
    if (b) rows.push(b);
  }
  // 3. power: coin flips with a planted edge, held for a fixed number of days
  for (const edge of [0, 0.05, 0.1, 0.2, 0.3]) {
    for (let k = 0; k < (quick ? 1 : 3); k++) {
      const hold = Math.round(uni(3, 15));
      const dir = R() < 0.75 ? 1 : -1;
      const s: Strategy = {
        name: 'informed',
        side: dir === 1 ? 'long' : 'short',
        entry: { logic: 'all', rules: [vol('lt', 0.5)] },
        exit: { logic: 'any', rules: [] },
        risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: hold },
        sizePct: 100,
        costs: { commissionBps: 1, slippageBps: 2 },
      };
      const c = test(`edge-${edge}`, sym, informedVolume(raw, R, uni(0.02, 0.08), edge, hold, dir), s);
      if (c) rows.push(c);
    }
  }
  log(`${sym}: ${rows.length} tests so far, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

function rate(xs: number[], alpha: number) {
  const v = xs.filter((x) => Number.isFinite(x));
  const k = v.filter((x) => x < alpha).length;
  const p = v.length ? k / v.length : NaN;
  return { rate: p, n: v.length, se: v.length ? Math.sqrt((p * (1 - p)) / v.length) : NaN };
}

/** Kolmogorov-Smirnov distance between the p-values and a uniform distribution. */
function ks(xs: number[]) {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  let d = 0;
  v.forEach((x, i) => (d = Math.max(d, Math.abs((i + 1) / v.length - x), Math.abs(x - i / v.length))));
  return d;
}

const summarize = (sel: Row[]) => {
  const judged = sel.filter((r) => r.trades >= MIN_TRADES);
  const out: Record<string, unknown> = { tests: sel.length, judged: judged.length };
  for (const m of METHODS)
    out[m] = { at05: rate(judged.map((r) => r.p[m]), 0.05), at10: rate(judged.map((r) => r.p[m]), 0.1), at01: rate(judged.map((r) => r.p[m]), 0.01), ks: ks(judged.map((r) => r.p[m])) };
  out.tTest = { at05: rate(judged.map((r) => r.tP), 0.05), ks: ks(judged.map((r) => r.tP)) };
  out.tTestExcess = { at05: rate(judged.map((r) => r.tExcessP), 0.05), ks: ks(judged.map((r) => r.tExcessP)) };
  return out;
};

const scenarios = [...new Set(rows.map((r) => r.scenario))];
const byScenario = Object.fromEntries(scenarios.map((s) => [s, summarize(rows.filter((r) => r.scenario === s))]));
const nullRows = rows.filter((r) => r.scenario === 'coin-real' || r.scenario === 'rules-shuffled');
const byRisk = Object.fromEntries([...new Set(nullRows.map((r) => r.risk))].map((k) => [k, summarize(nullRows.filter((r) => r.risk === k))]));
const result = {
  generated: new Date().toISOString().slice(0, 10),
  split: dev ? 'development tickers' : 'held-out tickers',
  tickers,
  runsPerTest: RUNS,
  minTrades: MIN_TRADES,
  byScenario,
  byRisk,
};
writeResult(dev ? 'calibration-dev' : 'calibration', result);
log(JSON.stringify(byScenario, null, 1));
log(JSON.stringify(byRisk, null, 1));
