import { describe, expect, it } from 'vitest';
import { adx, atr, bollinger, cci, donchian, ema, INDICATORS, macd, mfi, obv, psar, rsi, sma, stochastic, supertrend, wma, zscore } from './indicators';
import { runBacktest, type Bars } from './engine';
import { barsPerYearOf, computeStats, drawdownSeries } from './metrics';
import { SeriesCache, TEMPLATES, compareValues, evalCondition, tunableParams, type Strategy } from './strategy';
import { axisValues, optimize } from './optimize';
import { histogram, placeboTest } from './placebo';

const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(tol);

function makeBars(closes: number[], spread = 0.01): Bars {
  return {
    d: closes.map((_, i) => 15000 + i),
    o: closes.map((c, i) => (i === 0 ? c : closes[i - 1])),
    h: closes.map((c, i) => Math.max(c, i === 0 ? c : closes[i - 1]) * (1 + spread)),
    l: closes.map((c, i) => Math.min(c, i === 0 ? c : closes[i - 1]) * (1 - spread)),
    c: closes,
    v: closes.map(() => 1000),
  };
}

const sine = (n: number) => Array.from({ length: n }, (_, i) => 100 + 10 * Math.sin(i / 8) + i * 0.05);

describe('indicators', () => {
  it('SMA / WMA exact values', () => {
    const x = [1, 2, 3, 4, 5];
    expect(sma(x, 3).slice(2)).toEqual([2, 3, 4]);
    expect(Number.isNaN(sma(x, 3)[1])).toBe(true);
    close(wma(x, 3)[4], (3 * 1 + 4 * 2 + 5 * 3) / 6);
  });
  it('EMA is seeded with SMA and converges to a constant', () => {
    const e = ema([2, 4, 6, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8], 3);
    close(e[2], 4);
    close(e[3], 8 * 0.5 + 4 * 0.5);
    expect(Math.abs(e[e.length - 1] - 8)).toBeLessThan(1e-4);
  });
  it('RSI is 100 for a strictly rising series and 0 for falling', () => {
    const up = Array.from({ length: 40 }, (_, i) => 100 + i);
    expect(rsi(up, 14)[39]).toBe(100);
    const down = up.slice().reverse();
    close(rsi(down, 14)[39], 0);
  });
  it('RSI matches a hand-computed Wilder value', () => {
    // 3-period RSI on a tiny series
    const c = [10, 11, 10, 12, 13];
    // gains: 1,0,2,1  losses: 0,1,0,0
    // seed avg (first 3): g=(1+0+2)/3=1, l=(0+1+0)/3=1/3 -> at idx3
    // idx4: g=(1*2+1)/3=1, l=(1/3*2+0)/3=2/9
    const r = rsi(c, 3);
    close(r[3], 100 - 100 / (1 + 1 / (1 / 3)));
    close(r[4], 100 - 100 / (1 + 1 / (2 / 9)));
  });
  it('MACD hist = macd - signal', () => {
    const m = macd(sine(200));
    close(m.hist[150], m.macd[150] - m.signal[150]);
  });
  it('Bollinger collapses on a constant series', () => {
    const b = bollinger(new Array(30).fill(50), 20, 2);
    expect(b.upper[29]).toBe(50);
    expect(b.lower[29]).toBe(50);
  });
  it('ATR of constant-range bars equals the range', () => {
    const bars = { o: Array(40).fill(10), h: Array(40).fill(11), l: Array(40).fill(9), c: Array(40).fill(10), v: Array(40).fill(1) };
    close(atr(bars, 14)[39], 2);
  });
  it('Donchian excludes the current bar so breakouts are possible', () => {
    const b = makeBars([10, 11, 12, 13, 14, 15], 0);
    const dc = donchian(b, 3);
    expect(dc.upper[5]).toBe(14);
    expect(b.c[5] > dc.upper[5]).toBe(true);
  });
  it('stochastic, ADX, CCI, OBV, Supertrend, z-score produce finite values', () => {
    const b = makeBars(sine(300));
    const st = stochastic(b);
    expect(st.k[299]).toBeGreaterThanOrEqual(0);
    expect(st.k[299]).toBeLessThanOrEqual(100);
    const a = adx(b);
    expect(Number.isFinite(a.adx[299])).toBe(true);
    expect(Number.isFinite(cci(b)[299])).toBe(true);
    expect(obv(b)[0]).toBe(1000);
    expect(obv(b)[1]).toBe(b.c[1] > b.c[0] ? 2000 : 0);
    expect([1, -1]).toContain(supertrend(b).direction[299]);
    expect(Number.isFinite(zscore(b.c)[299])).toBe(true);
  });
  it('every registered indicator computes with default params without throwing', () => {
    const b = makeBars(sine(400));
    for (const def of INDICATORS) {
      const out = def.compute(b, def.params.map((p) => p.default));
      for (const o of def.outputs) expect(out[o].length).toBe(400);
    }
  });
});

describe('conditions', () => {
  it('crossesAbove fires exactly once on the crossing bar', () => {
    const b = makeBars([1, 2, 3, 4, 5]);
    const cache = new SeriesCache(b);
    const cond = { left: { type: 'price', field: 'close' } as const, op: 'crossesAbove' as const, right: { type: 'number', value: 2.5 } as const };
    expect([0, 1, 2, 3, 4].map((t) => evalCondition(cache, cond, t))).toEqual([false, false, true, false, false]);
  });
});

const always: Strategy = {
  name: 'always',
  side: 'long',
  entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'number', value: 0 } }] },
  exit: { logic: 'all', rules: [] },
  risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: null },
  sizePct: 100,
  costs: { commissionBps: 0, slippageBps: 0 },
};

describe('engine', () => {
  it('enters on the NEXT open after a signal (no look-ahead)', () => {
    const b = makeBars([100, 110, 121, 133.1]);
    const r = runBacktest(b, always);
    expect(r.trades[0].entryIndex).toBe(1);
    expect(r.trades[0].entryPrice).toBe(b.o[1]);
  });
  it('always-in with no costs matches buy & hold from the second open', () => {
    const closes = sine(300);
    const b = makeBars(closes);
    const r = runBacktest(b, always);
    close(r.equity[r.equity.length - 1] / 10000, closes[299] / b.o[1], 1e-9);
    expect(r.trades[0].reason).toBe('end');
  });
  it('costs reduce returns', () => {
    const b = makeBars(sine(300));
    const free = runBacktest(b, { ...TEMPLATES[3].strategy, costs: { commissionBps: 0, slippageBps: 0 } });
    const costly = runBacktest(b, { ...TEMPLATES[3].strategy, costs: { commissionBps: 50, slippageBps: 50 } });
    expect(free.trades.length).toBeGreaterThan(0);
    expect(costly.equity[costly.equity.length - 1]).toBeLessThan(free.equity[free.equity.length - 1]);
  });
  it('stop loss caps the loss and fills at the stop price (or the open on a gap)', () => {
    // enter at 100, price drifts to 95 intrabar on bar 2
    const b: Bars = { d: [0, 1, 2, 3], o: [100, 100, 99, 90], h: [100, 101, 99.5, 91], l: [100, 99, 94, 89], c: [100, 100, 95, 90], v: [1, 1, 1, 1] };
    const s = { ...always, risk: { ...always.risk, stopLossPct: 5 } };
    const r = runBacktest(b, s);
    expect(r.trades[0].reason).toBe('stop');
    close(r.trades[0].exitPrice, 95);
    close(r.trades[0].returnPct, -0.05);
  });
  it('gap through the stop fills at the open', () => {
    const b: Bars = { d: [0, 1, 2], o: [100, 100, 80], h: [100, 101, 82], l: [100, 99, 79], c: [100, 100, 81], v: [1, 1, 1] };
    const r = runBacktest(b, { ...always, risk: { ...always.risk, stopLossPct: 5 } });
    close(r.trades[0].exitPrice, 80);
  });
  it('short positions profit when price falls', () => {
    const closes = Array.from({ length: 50 }, (_, i) => 100 - i);
    const r = runBacktest(makeBars(closes, 0), { ...always, side: 'short' });
    expect(r.trades[0].pnl).toBeGreaterThan(0);
    expect(r.equity[r.equity.length - 1]).toBeGreaterThan(10000);
  });
  it('time exit respects maxBars', () => {
    const r = runBacktest(makeBars(sine(100)), { ...always, risk: { ...always.risk, maxBars: 5 } });
    for (const t of r.trades.slice(0, -1)) expect(t.bars).toBe(5);
  });
});

describe('metrics', () => {
  it('drawdown series', () => {
    expect(drawdownSeries([1, 2, 1, 4])).toEqual([0, 0, -0.5, 0]);
  });
  it('stats are internally consistent', () => {
    const b = makeBars(sine(500));
    const r = runBacktest(b, TEMPLATES[3].strategy);
    const s = computeStats(r, b.d);
    expect(s.trades).toBe(r.trades.length);
    expect(s.winRate).toBeGreaterThanOrEqual(0);
    expect(s.winRate).toBeLessThanOrEqual(1);
    expect(s.exposure).toBeGreaterThan(0);
    expect(s.maxDrawdown).toBeLessThanOrEqual(0);
  });
  it('buy and hold return matches the benchmark curve, bought at the first open', () => {
    // The first bar opens well below its close, so measuring from the first close would differ.
    const b = makeBars(sine(300));
    b.o[0] = b.c[0] * 0.9;
    const r = runBacktest(b, TEMPLATES[3].strategy);
    const s = computeStats(r, b.d);
    const initial = r.equity[0];
    close(s.buyHoldReturn, r.benchmark[r.benchmark.length - 1] / initial - 1);
    close(s.buyHoldReturn, b.c[b.c.length - 1] / b.o[0] - 1, 1e-9);
  });
});

describe('optimizer', () => {
  it('axisValues', () => {
    expect(axisValues(10, 30, 10)).toEqual([10, 20, 30]);
    expect(axisValues(1, 100, 1).length).toBe(25);
  });
  it('finds a valid best cell and evaluates out-of-sample', async () => {
    const b = makeBars(sine(800));
    const strat = TEMPLATES[0].strategy;
    const refs = tunableParams(strat);
    expect(refs.length).toBeGreaterThan(0);
    const res = await optimize(b, strat, {
      x: { ref: refs[0], values: [10, 20, 30] },
      y: { ref: refs[1], values: [40, 80] },
      objective: 'sharpe',
      start: 0,
      end: 800,
      inSampleFraction: 0.7,
      minTrades: 0,
    });
    expect(res.cells.length).toBe(6);
    expect(res.outOfSample).not.toBeNull();
    expect(Math.max(...res.cells.map((c) => c.score))).toBe(res.best.score);
    expect(refs[0].get(res.bestStrategy)).toBe(res.best.x);
  });
  it('links identical indicator operands across entry and exit', () => {
    const strat = TEMPLATES[0].strategy; // SMA(50) x SMA(200), in both entry and exit
    const refs = tunableParams(strat);
    expect(refs.map((r) => r.label)).toEqual(['SMA(50) period', 'SMA(200) period']);
    const s2 = refs[0].set(strat, 30);
    const left = (g: 'entry' | 'exit') => (s2[g].rules[0].left as { params: number[] }).params[0];
    expect(left('entry')).toBe(30);
    expect(left('exit')).toBe(30);
    expect((strat.entry.rules[0].left as { params: number[] }).params[0]).toBe(50); // original untouched
  });
});

describe('placebo test', () => {
  const closes = Array.from({ length: 600 }, (_, i) => 100 * Math.exp(0.0003 * i + 0.02 * Math.sin(i / 5)));
  const bars = makeBars(closes);
  const strategy = TEMPLATES[3].strategy as Strategy;
  const result = runBacktest(bars, strategy);

  it('is deterministic for a seed and keeps the trade count', () => {
    const a = placeboTest(bars, result, strategy, { runs: 200, seed: 7 })!;
    const b = placeboTest(bars, result, strategy, { runs: 200, seed: 7 })!;
    expect(a.samples).toEqual(b.samples);
    expect(a.samples).toHaveLength(200);
    expect(a.trades).toBe(result.trades.length);
    expect(a.pValue).toBeGreaterThan(0);
    expect(a.pValue).toBeLessThanOrEqual(1);
    close(a.beat + a.samples.filter((s) => s >= a.actual).length / 200, 1);
  });

  it('flags a strategy that perfectly times the market and passes a random one', () => {
    // trades that each earned 5% are far better than random timing on this series
    const oracle = { ...result, trades: result.trades.map((t) => ({ ...t, returnPct: 0.05 })) };
    expect(placeboTest(bars, oracle, strategy, { runs: 300 })!.pValue).toBeLessThan(0.01);
    // a "strategy" whose trades earned exactly the median placebo is unremarkable
    const p = placeboTest(bars, result, strategy, { runs: 300 })!;
    const med = [...p.samples].sort((x, y) => x - y)[150];
    const per = Math.pow(1 + med, 1 / result.trades.length) - 1;
    const mediocre = { ...result, trades: result.trades.map((t) => ({ ...t, returnPct: per / (strategy.sizePct / 100) })) };
    expect(placeboTest(bars, mediocre, strategy, { runs: 300 })!.pValue).toBeGreaterThan(0.2);
  });

  it('records each run’s path without changing the result', () => {
    const plain = placeboTest(bars, result, strategy, { runs: 120, seed: 9 })!;
    const rec = placeboTest(bars, result, strategy, { runs: 120, seed: 9, record: { every: 7, trades: 2 } })!;
    expect(rec.samples).toEqual(plain.samples);
    expect(rec.paths).toHaveLength(120);
    expect(rec.pathIndex![0]).toBe(0);
    expect(rec.pathIndex![rec.pathIndex!.length - 1]).toBe(result.end - result.start - 1);
    rec.paths!.forEach((p, i) => {
      expect(Math.abs(p[0] - 1)).toBeLessThan(0.2);
      expect(p[p.length - 1]).toBeCloseTo(1 + rec.samples[i], 5);
    });
    expect(rec.runTrades).toHaveLength(2);
    expect(rec.runTrades![0]).toHaveLength(result.trades.length);
    expect(plain.paths).toBeUndefined();
  });

  it('returns null when there are no trades', () => {
    expect(placeboTest(bars, { ...result, trades: [] }, strategy)).toBeNull();
  });

  it('builds a histogram that counts every sample', () => {
    const h = histogram([0, 0.1, 0.2, 0.2, 0.5], 5, 0.7);
    expect(h.reduce((s, b) => s + b.count, 0)).toBe(5);
    expect(h[h.length - 1].hi).toBeCloseTo(0.7);
  });
});

describe('fixes found by the reference check', () => {
  const bars = (o: number[], h: number[], l: number[], c: number[], v = c.map(() => 1000)): Bars => ({ d: c.map((_, i) => 15000 + i), o, h, l, c, v });

  it('rule comparisons treat values equal to ten digits as equal', () => {
    expect(compareValues(5.75, 5.749999999999995)).toBe(0);
    expect(compareValues(5.75, 5.7499)).toBe(1);
    expect(compareValues(-1, 1)).toBe(-1);
  });

  it('true range needs a previous close, so ATR starts one bar later', () => {
    const b = makeBars(sine(40));
    expect(Number.isNaN(atr(b, 5)[4])).toBe(true);
    expect(Number.isFinite(atr(b, 5)[5])).toBe(true);
  });

  it('MFI ignores typical-price differences that are only rounding', () => {
    // the last two days have the same typical price in exact arithmetic but not in binary
    const h = [75.5087, 75.5647, 75.7141, 75.6487, 75.8075, 75.8355];
    const l = [75.3126, 75.4247, 75.5367, 75.5647, 75.6861, 75.7141];
    const c = [75.4153, 75.4714, 75.6581, 75.5834, 75.7981, 75.7421];
    const v = [36704500, 38106100, 34221500, 25702800, 27248800, 33075600];
    const tp = h.map((x, i) => (x + l[i] + c[i]) / 3);
    expect(tp[5]).not.toBe(tp[4]);
    const m = mfi(bars(c, h, l, c, v), 5)[5];
    // up days 1, 2 and 4; day 3 down; day 5 unchanged
    const flow = (i: number) => tp[i] * v[i];
    close(m, 100 - 100 / (1 + (flow(1) + flow(2) + flow(4)) / flow(3)), 1e-9);
  });

  it('parabolic SAR never reverses into the bar that triggered it', () => {
    const c = Array.from({ length: 60 }, (_, i) => (i < 40 ? 100 + i : 140 - 6 * (i - 40)));
    const h = c.map((x, i) => x + (i === 40 ? 8 : 1));
    const l = c.map((x) => x - 1);
    const sar = psar(bars(c, h, l, c), 0.02, 0.2);
    const flip = sar.findIndex((s, i) => i > 1 && s > c[i] && sar[i - 1] < c[i - 1]);
    expect(flip).toBeGreaterThan(0);
    expect(sar[flip]).toBeGreaterThanOrEqual(Math.max(h[flip], h[flip - 1]));
  });

  it('OBV starts from the first day’s volume', () => {
    const b = makeBars([10, 11, 10.5]);
    expect(obv(b)).toEqual([1000, 2000, 1000]);
  });

  it('a short that loses everything is closed and the account stops trading', () => {
    const c = Array.from({ length: 80 }, (_, i) => 100 * Math.pow(1.04, i));
    const b = makeBars(c);
    const s: Strategy = { ...TEMPLATES[0].strategy, side: 'short', entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'number', value: 0 } }] }, exit: { logic: 'any', rules: [] } };
    const r = runBacktest(b, s);
    expect(r.trades.length).toBe(1);
    expect(r.trades[0].reason).toBe('ruin');
    const st = computeStats(r, b.d);
    expect(st.maxDrawdown).toBeGreaterThanOrEqual(-1);
    expect(Number.isFinite(st.volatility)).toBe(true);
  });

  it('a stopped-out trade went at least as far against it as its exit', () => {
    const c = [100, 100, 100, 100, 95, 90, 90, 90];
    const b = bars(c, c, c.map((x) => x * 0.995), c);
    const s: Strategy = { ...TEMPLATES[0].strategy, entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'number', value: 0 } }] }, exit: { logic: 'any', rules: [] }, risk: { stopLossPct: 3, takeProfitPct: null, trailingStopPct: null, maxBars: null } };
    const t = runBacktest(b, s).trades[0];
    expect(t.reason).toBe('stop');
    // the excursion uses the market price at the exit, before the exit's slippage
    const market = t.exitPrice / (1 - s.costs.slippageBps / 10_000);
    close(t.mae, market / t.entryPrice - 1, 1e-12);
    expect(t.mae).toBeLessThan(-0.03);
  });

  it('crypto is annualized with 365 days', () => {
    expect(barsPerYearOf(Array.from({ length: 800 }, (_, i) => 15000 + i))).toBe(365);
    expect(barsPerYearOf(Array.from({ length: 800 }, (_, i) => 15000 + i + 2 * Math.floor(i / 5)))).toBe(252);
  });

  it('the t-test uses Student t: two trades of +1% and +3% are not significant', () => {
    const r = runBacktest(makeBars(sine(50)), TEMPLATES[0].strategy);
    const st = computeStats({ ...r, trades: [{ ...(r.trades[0] ?? ({} as never)), returnPct: 0.01, pnl: 1, bars: 1 }, { ...(r.trades[0] ?? ({} as never)), returnPct: 0.03, pnl: 3, bars: 1 }] }, makeBars(sine(50)).d);
    // t = 2 with 1 degree of freedom: p = 0.1476 (the normal curve would say 0.023)
    close(st.pValue, 0.14758361765043326, 1e-6);
  });
});
