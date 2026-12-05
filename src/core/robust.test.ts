import { describe, expect, it } from 'vitest';
import { betaInc, moments, normCdf, normInv, quantile, rng, studentTSf } from './stats';
import { bootstrap, cagrOf, dailyReturns, deflatedSharpe, expectedMaxSharpe, maxDrawdownOf, pbo, probabilisticSharpe, sharpeOf } from './robust';
import { runBacktest, type Bars } from './engine';
import { walkForward } from './optimize';
import { TEMPLATES, tunableParams } from './strategy';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('distribution helpers match SciPy', () => {
  it('Student t upper tail', () => {
    near(studentTSf(2.0, 5), 0.050969739414929174, 1e-9);
    near(studentTSf(-1.3, 12), 0.8909914144582429, 1e-9);
    near(studentTSf(0.5, 100), 0.3090867829154433, 1e-9);
    near(studentTSf(3.5, 3), 0.019740518809641387, 1e-9);
    near(studentTSf(1.7, 40), 0.04844772881178727, 1e-9);
    expect(studentTSf(0, 7)).toBeCloseTo(0.5, 12);
  });
  it('normal CDF and its inverse', () => {
    near(normCdf(-3), 0.0013498980316300933, 1e-7);
    near(normCdf(-1.2), 0.11506967022170822, 1e-7);
    near(normCdf(0.7), 0.758036347776927, 1e-7);
    near(normCdf(2.5), 0.9937903346742238, 1e-7);
    near(normInv(0.001), -3.090232306167813, 1e-8);
    near(normInv(0.025), -1.9599639845400545, 1e-8);
    near(normInv(0.9), 1.2815515655446004, 1e-8);
    expect(normInv(0.5)).toBeCloseTo(0, 12);
  });
  it('incomplete beta at its symmetric point and quantiles', () => {
    near(betaInc(0.5, 3, 3), 0.5, 1e-12);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });
});

describe('Sharpe ratio statistics', () => {
  const x = [0.01, -0.02, 0.015, 0.003, -0.007, 0.02, -0.001, 0.004, 0.009, -0.012];
  it('probabilistic Sharpe ratio matches a SciPy computation', () => {
    const m = moments(x);
    near(m.skew, -0.34936915740338315, 1e-12);
    near(m.kurt, 2.210672898485148, 1e-12);
    near(probabilisticSharpe(x), 0.6886981044685274, 1e-6);
  });
  it('expected maximum Sharpe grows with the number of trials and is zero for one', () => {
    expect(expectedMaxSharpe(1, 0.01)).toBe(0);
    expect(expectedMaxSharpe(100, 0.01)).toBeGreaterThan(expectedMaxSharpe(10, 0.01));
    // Bailey and López de Prado: about 2.5 standard deviations for 100 trials
    near(expectedMaxSharpe(100, 1), 2.53, 0.02);
  });
  it('deflation lowers the probability as trials are added', () => {
    const r = Array.from({ length: 1000 }, (_, i) => 0.0005 + 0.01 * Math.sin(i * 1.7));
    const one = probabilisticSharpe(r);
    const many = deflatedSharpe(r, Array.from({ length: 50 }, (_, i) => (i - 25) / 500)).dsr;
    expect(many).toBeLessThan(one);
  });
});

describe('bootstrap ranges', () => {
  const rand = rng(3);
  const r = Array.from({ length: 1500 }, () => 0.0004 + 0.01 * (rand() - 0.5) * 3.4);
  it('is deterministic for a seed and brackets the sample values', () => {
    const a = bootstrap(r, 252, { samples: 300, seed: 1 })!;
    const b = bootstrap(r, 252, { samples: 300, seed: 1 })!;
    expect(a).toEqual(b);
    const s = sharpeOf(r, 252);
    expect(a.sharpe.lo).toBeLessThan(s);
    expect(a.sharpe.hi).toBeGreaterThan(s);
    const c = cagrOf(r, 252);
    expect(a.cagr.lo).toBeLessThan(c);
    expect(a.cagr.hi).toBeGreaterThan(c);
    expect(a.maxDrawdown.lo).toBeLessThanOrEqual(a.maxDrawdown.hi);
  });
  it('needs a few months of returns', () => {
    expect(bootstrap(r.slice(0, 30), 252)).toBeNull();
  });
  it('drawdown and returns helpers', () => {
    expect(maxDrawdownOf([0.1, -0.5, 0.2])).toBeCloseTo(-0.5, 12);
    const d = dailyReturns([100, 110, 99]);
    near(d[0], 0.1, 1e-12);
    near(d[1], -0.1, 1e-12);
  });
});

describe('probability of backtest overfitting', () => {
  const rand = rng(9);
  const noise = (n: number) => Array.from({ length: n }, () => rand() - 0.5);
  it('is near zero when one setting is genuinely better everywhere', () => {
    const series = Array.from({ length: 10 }, (_, k) => noise(800).map((v) => v * 0.01 + (k === 3 ? 0.004 : 0)));
    const res = pbo(series, 10)!;
    expect(res.splits).toBe(252);
    expect(res.pbo).toBeLessThan(0.05);
  });
  it('is near one half when every setting is pure noise', () => {
    let total = 0;
    for (let k = 0; k < 20; k++) total += pbo(Array.from({ length: 8 }, () => noise(400)), 10)!.pbo;
    near(total / 20, 0.5, 0.12);
  });
});

describe('walk-forward', () => {
  it('fits on the past only and tests on the following stretch', async () => {
    const n = 1500;
    const c = Array.from({ length: n }, (_, i) => 100 + 15 * Math.sin(i / 30) + i * 0.02);
    const bars: Bars = {
      d: c.map((_, i) => 15000 + i),
      o: c.map((v, i) => (i ? c[i - 1] : v)),
      h: c.map((v, i) => Math.max(v, i ? c[i - 1] : v) * 1.01),
      l: c.map((v, i) => Math.min(v, i ? c[i - 1] : v) * 0.99),
      c,
      v: c.map(() => 1000),
    };
    const s = TEMPLATES[0].strategy;
    const refs = tunableParams(s);
    const wf = (await walkForward(bars, s, { x: { ref: refs[0], values: [10, 20, 30] }, y: { ref: refs[1], values: [60, 90] }, objective: 'sharpe', start: 0, end: n, folds: 4 }))!;
    expect(wf.folds.length).toBe(4);
    for (const [i, f] of wf.folds.entries()) {
      expect(f.trainStart).toBe(0);
      expect(f.testEnd).toBeGreaterThan(f.trainEnd);
      if (i) expect(f.trainEnd).toBe(wf.folds[i - 1].testEnd);
    }
    expect(wf.returns.length).toBe(wf.folds.reduce((s2, f) => s2 + (f.testEnd - f.trainEnd - 1), 0));
    expect(Number.isFinite(wf.sharpe)).toBe(true);
    expect(runBacktest(bars, s).trades.length).toBeGreaterThan(0);
  });
});
