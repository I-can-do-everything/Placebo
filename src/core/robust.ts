/**
 * Overfitting-aware statistics: bootstrap ranges for the headline figures, the probabilistic
 * and deflated Sharpe ratios, and the probability of backtest overfitting. Each was checked on
 * simulated and real data before it was put in front of users; VALIDATION.md has the numbers.
 */
import { mean, moments, normCdf, normInv, quantile, rng, sd } from './stats';

/** Daily returns of an equity curve. */
export const dailyReturns = (equity: ArrayLike<number>): number[] => {
  const out: number[] = [];
  for (let i = 1; i < equity.length; i++) out.push(equity[i] / equity[i - 1] - 1);
  return out;
};

export function sharpeOf(r: ArrayLike<number>, perYear: number): number {
  const s = sd(r);
  return s > 0 ? (mean(r) / s) * Math.sqrt(perYear) : 0;
}

export function cagrOf(r: ArrayLike<number>, perYear: number): number {
  let lg = 0;
  for (let i = 0; i < r.length; i++) lg += Math.log1p(r[i]);
  return r.length ? Math.expm1((lg * perYear) / r.length) : 0;
}

export function maxDrawdownOf(r: ArrayLike<number>): number {
  let eq = 1;
  let peak = 1;
  let dd = 0;
  for (let i = 0; i < r.length; i++) {
    eq *= 1 + r[i];
    if (eq > peak) peak = eq;
    else dd = Math.min(dd, eq / peak - 1);
  }
  return dd;
}

export interface Range {
  lo: number;
  hi: number;
}

export interface BootstrapResult {
  /** Two-sided interval at `level` for the Sharpe ratio and CAGR, from resampled daily returns. */
  sharpe: Range;
  cagr: Range;
  /** Range of the deepest drawdown a period this long could plausibly have produced. */
  maxDrawdown: Range;
  /** Share of resamples with a Sharpe ratio above zero. */
  sharpePositive: number;
  level: number;
  samples: number;
  blockLength: number;
}

/**
 * Stationary block bootstrap (Politis and Romano 1994): resamples the daily returns in blocks of
 * random length with mean `blockLength`, which keeps the calm and stormy stretches that real
 * returns come in. Resampling single days (blockLength 1) made the ranges too narrow on such
 * data; see VALIDATION.md for the coverage of both.
 */
export function bootstrap(
  returns: ArrayLike<number>,
  perYear: number,
  opts: { samples?: number; blockLength?: number; level?: number; seed?: number } = {},
): BootstrapResult | null {
  const n = returns.length;
  if (n < 60) return null;
  const B = opts.samples ?? 1000;
  const L = Math.max(1, opts.blockLength ?? 20);
  const level = opts.level ?? 0.9;
  const rand = rng(opts.seed ?? 7);
  const p = 1 / L;
  const sh: number[] = [];
  const cg: number[] = [];
  const dd: number[] = [];
  const x = new Float64Array(n);
  for (let b = 0; b < B; b++) {
    let j = Math.floor(rand() * n);
    for (let i = 0; i < n; i++) {
      if (i > 0 && rand() < p) j = Math.floor(rand() * n);
      else if (i > 0) j = (j + 1) % n;
      x[i] = returns[j];
    }
    sh.push(sharpeOf(x, perYear));
    cg.push(cagrOf(x, perYear));
    dd.push(maxDrawdownOf(x));
  }
  const a = (1 - level) / 2;
  const iv = (v: number[]): Range => {
    v.sort((p1, p2) => p1 - p2);
    return { lo: quantile(v, a), hi: quantile(v, 1 - a) };
  };
  return { sharpe: iv(sh), cagr: iv(cg), maxDrawdown: iv(dd), sharpePositive: sh.filter((v) => v > 0).length / B, level, samples: B, blockLength: L };
}

const EULER = 0.5772156649015329;

/**
 * Expected best Sharpe ratio (per period) among `trials` independent strategies with no skill,
 * whose Sharpe ratios vary with variance `variance` (Bailey and López de Prado 2014, eq. 3).
 */
export function expectedMaxSharpe(trials: number, variance: number): number {
  if (trials <= 1 || !(variance > 0)) return 0;
  return Math.sqrt(variance) * ((1 - EULER) * normInv(1 - 1 / trials) + EULER * normInv(1 - 1 / (trials * Math.E)));
}

/**
 * Probabilistic Sharpe ratio: the probability that the true Sharpe ratio is above `benchmark`
 * (per period), allowing for the sample length and for skewed, fat-tailed returns
 * (Bailey and López de Prado 2012).
 */
export function probabilisticSharpe(returns: ArrayLike<number>, benchmark = 0): number {
  const n = returns.length;
  if (n < 3) return NaN;
  const s = sd(returns);
  if (!(s > 0)) return NaN;
  const sr = mean(returns) / s;
  const { skew, kurt } = moments(returns);
  const denom = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return normCdf(((sr - benchmark) * Math.sqrt(n - 1)) / denom);
}

/**
 * Deflated Sharpe ratio: the probabilistic Sharpe ratio measured against the best Sharpe ratio
 * that `trials` attempts with no skill would be expected to reach. `trialSharpes` are the per-period
 * Sharpe ratios of all the settings that were tried (the optimizer grid).
 */
export function deflatedSharpe(returns: ArrayLike<number>, trialSharpes: number[]): { dsr: number; benchmark: number; trials: number } {
  const finite = trialSharpes.filter(Number.isFinite);
  const N = finite.length;
  const v = N > 1 ? sd(finite) ** 2 : 0;
  const benchmark = expectedMaxSharpe(N, v);
  return { dsr: probabilisticSharpe(returns, benchmark), benchmark, trials: N };
}

export interface PboResult {
  /** Probability of backtest overfitting: share of splits where the in-sample winner ranks in the bottom half out-of-sample. */
  pbo: number;
  /** Logit of the winner's out-of-sample relative rank, one per split. */
  logits: number[];
  splits: number;
  blocks: number;
}

/**
 * Probability of backtest overfitting by combinatorially symmetric cross-validation (Bailey,
 * Borwein, López de Prado and Zhu 2017). `returns[k]` holds the daily returns of grid setting k
 * over the same days. The days are cut into `blocks` equal parts; every way of choosing half of
 * them as the fitting set is tried, the best setting on that half is found, and its rank among all
 * settings on the other half is recorded.
 */
export function pbo(returns: ArrayLike<number>[], blocks = 16): PboResult | null {
  const N = returns.length;
  if (N < 2) return null;
  const T = Math.min(...returns.map((r) => r.length));
  const S = blocks % 2 ? blocks - 1 : blocks;
  if (T < S * 5 || S < 4) return null;
  // per-block sums, sums of squares and counts for every setting
  const edges = Array.from({ length: S + 1 }, (_, i) => Math.round((i * T) / S));
  const sum = new Float64Array(N * S);
  const sq = new Float64Array(N * S);
  for (let k = 0; k < N; k++) {
    const r = returns[k];
    for (let b = 0; b < S; b++) {
      let s1 = 0;
      let s2 = 0;
      for (let t = edges[b]; t < edges[b + 1]; t++) {
        s1 += r[t];
        s2 += r[t] * r[t];
      }
      sum[k * S + b] = s1;
      sq[k * S + b] = s2;
    }
  }
  const cnt = edges.slice(1).map((e, i) => e - edges[i]);
  const half = S / 2;
  const logits: number[] = [];
  const isSh = new Float64Array(N);
  const oosSh = new Float64Array(N);
  const pick = new Array<boolean>(S).fill(false);
  const sharpe = (s1: number, s2: number, c: number) => {
    const m = s1 / c;
    const v = (s2 - c * m * m) / (c - 1);
    return v > 0 ? m / Math.sqrt(v) : m > 0 ? Infinity : m < 0 ? -Infinity : 0;
  };
  const visit = (from: number, left: number) => {
    if (left === 0) {
      for (let k = 0; k < N; k++) {
        let a1 = 0, a2 = 0, ac = 0, b1 = 0, b2 = 0, bc = 0; // prettier-ignore
        for (let b = 0; b < S; b++) {
          if (pick[b]) {
            a1 += sum[k * S + b];
            a2 += sq[k * S + b];
            ac += cnt[b];
          } else {
            b1 += sum[k * S + b];
            b2 += sq[k * S + b];
            bc += cnt[b];
          }
        }
        isSh[k] = sharpe(a1, a2, ac);
        oosSh[k] = sharpe(b1, b2, bc);
      }
      let best = 0;
      for (let k = 1; k < N; k++) if (isSh[k] > isSh[best]) best = k;
      // relative rank of the winner out-of-sample, ties counted half
      let below = 0;
      for (let k = 0; k < N; k++) if (k !== best) below += oosSh[k] < oosSh[best] ? 1 : oosSh[k] === oosSh[best] ? 0.5 : 0;
      const w = (below + 1) / (N + 1);
      logits.push(Math.log(w / (1 - w)));
      return;
    }
    for (let b = from; b <= S - left; b++) {
      pick[b] = true;
      visit(b + 1, left - 1);
      pick[b] = false;
    }
  };
  // all C(S, S/2) splits, as in the paper (each split and its mirror image both count)
  visit(0, half);
  return { pbo: logits.filter((l) => l <= 0).length / logits.length, logits, splits: logits.length, blocks: S };
}
