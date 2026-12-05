/**
 * Technical indicators. Every function returns arrays aligned to the input
 * (same length), with NaN during the warm-up period. No look-ahead: value[t]
 * only uses data up to and including bar t (Donchian uses bars before t).
 */

export interface OHLCV {
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
}

const nan = (n: number) => new Array<number>(n).fill(NaN);

/**
 * Window lengths come from user input, share links and the optimizer. A negative,
 * fractional, huge or non-finite period would otherwise make the loops below index far
 * outside the array (and grow it without bound), so every windowed function goes through this.
 * Returns null when no value can ever be produced, in which case callers return all NaN.
 */
const win = (period: number, length: number): number | null => {
  if (!Number.isFinite(period)) return null;
  const p = Math.max(1, Math.floor(period));
  return p > length ? null : p;
};

export function sma(x: number[], period: number): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < x.length; i++) {
    if (Number.isNaN(x[i])) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += x[i];
    count++;
    if (count > period) sum -= x[i - period];
    if (count >= period) out[i] = sum / period;
  }
  return out;
}

/** EMA seeded with the SMA of the first `period` valid values. */
export function ema(x: number[], period: number): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  const k = 2 / (period + 1);
  let start = x.findIndex((v) => !Number.isNaN(v));
  if (start < 0) return out;
  if (start + period > x.length) return out;
  let s = 0;
  for (let i = start; i < start + period; i++) s += x[i];
  let prev = s / period;
  out[start + period - 1] = prev;
  for (let i = start + period; i < x.length; i++) {
    prev = x[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's smoothing (RMA), alpha = 1/period. */
export function rma(x: number[], period: number): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  const start = x.findIndex((v) => !Number.isNaN(v));
  if (start < 0 || start + period > x.length) return out;
  let s = 0;
  for (let i = start; i < start + period; i++) s += x[i];
  let prev = s / period;
  out[start + period - 1] = prev;
  for (let i = start + period; i < x.length; i++) {
    prev = (prev * (period - 1) + x[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function wma(x: number[], period: number): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < x.length; i++) {
    let s = 0;
    for (let j = 0; j < period; j++) s += x[i - j] * (period - j);
    out[i] = s / denom;
  }
  return out;
}

export function stdev(x: number[], period: number): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  for (let i = period - 1; i < x.length; i++) {
    let m = 0;
    for (let j = i - period + 1; j <= i; j++) m += x[j];
    m /= period;
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += (x[j] - m) ** 2;
    out[i] = Math.sqrt(s / period);
  }
  return out;
}

export function highest(x: number[], period: number, excludeCurrent = false): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  const sh = excludeCurrent ? 1 : 0;
  for (let i = period - 1 + sh; i < x.length; i++) {
    let m = -Infinity;
    for (let j = i - period + 1 - sh; j <= i - sh; j++) m = Math.max(m, x[j]);
    out[i] = m;
  }
  return out;
}

export function lowest(x: number[], period: number, excludeCurrent = false): number[] {
  const out = nan(x.length);
  const p = win(period, x.length);
  if (p === null) return out;
  period = p;
  const sh = excludeCurrent ? 1 : 0;
  for (let i = period - 1 + sh; i < x.length; i++) {
    let m = Infinity;
    for (let j = i - period + 1 - sh; j <= i - sh; j++) m = Math.min(m, x[j]);
    out[i] = m;
  }
  return out;
}

export function rsi(c: number[], period = 14): number[] {
  const gains = c.map((v, i) => (i === 0 ? NaN : Math.max(v - c[i - 1], 0)));
  const losses = c.map((v, i) => (i === 0 ? NaN : Math.max(c[i - 1] - v, 0)));
  const ag = rma(gains, period);
  const al = rma(losses, period);
  return ag.map((g, i) => (Number.isNaN(g) ? NaN : al[i] === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / al[i])));
}

export function macd(c: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(c, fast);
  const s = ema(c, slow);
  const line = f.map((v, i) => v - s[i]);
  const sig = ema(line, signal);
  return { macd: line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function bollinger(c: number[], period = 20, mult = 2) {
  const mid = sma(c, period);
  const sd = stdev(c, period);
  const upper = mid.map((m, i) => m + mult * sd[i]);
  const lower = mid.map((m, i) => m - mult * sd[i]);
  return {
    upper,
    middle: mid,
    lower,
    percentB: c.map((v, i) => (v - lower[i]) / (upper[i] - lower[i])),
    width: mid.map((m, i) => (upper[i] - lower[i]) / m),
  };
}

export function trueRange(b: OHLCV): number[] {
  return b.c.map((_, i) => (i === 0 ? b.h[0] - b.l[0] : Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - b.c[i - 1]), Math.abs(b.l[i] - b.c[i - 1]))));
}

export const atr = (b: OHLCV, period = 14) => rma(trueRange(b), period);

export function stochastic(b: OHLCV, kPeriod = 14, dPeriod = 3, smooth = 3) {
  const hh = highest(b.h, kPeriod);
  const ll = lowest(b.l, kPeriod);
  const raw = b.c.map((c, i) => (hh[i] === ll[i] ? 50 : (100 * (c - ll[i])) / (hh[i] - ll[i])));
  const k = sma(raw, smooth);
  return { k, d: sma(k, dPeriod) };
}

export function adx(b: OHLCV, period = 14) {
  const n = b.c.length;
  const plusDM = nan(n);
  const minusDM = nan(n);
  for (let i = 1; i < n; i++) {
    const up = b.h[i] - b.h[i - 1];
    const down = b.l[i - 1] - b.l[i];
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const tr = trueRange(b);
  tr[0] = NaN;
  const atrS = rma(tr, period);
  const pS = rma(plusDM, period);
  const mS = rma(minusDM, period);
  const plusDI = pS.map((v, i) => (100 * v) / atrS[i]);
  const minusDI = mS.map((v, i) => (100 * v) / atrS[i]);
  const dx = plusDI.map((p, i) => {
    const s = p + minusDI[i];
    return s === 0 ? 0 : (100 * Math.abs(p - minusDI[i])) / s;
  });
  return { adx: rma(dx, period), plusDI, minusDI };
}

export function cci(b: OHLCV, period = 20): number[] {
  period = win(period, b.c.length) ?? Infinity;
  const tp = b.c.map((c, i) => (b.h[i] + b.l[i] + c) / 3);
  const m = sma(tp, period);
  const out = nan(tp.length);
  for (let i = period - 1; i < tp.length; i++) {
    let md = 0;
    for (let j = i - period + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]);
    md /= period;
    out[i] = md === 0 ? 0 : (tp[i] - m[i]) / (0.015 * md);
  }
  return out;
}

export function obv(b: OHLCV): number[] {
  const out = new Array<number>(b.c.length).fill(0);
  for (let i = 1; i < b.c.length; i++) out[i] = out[i - 1] + (b.c[i] > b.c[i - 1] ? b.v[i] : b.c[i] < b.c[i - 1] ? -b.v[i] : 0);
  return out;
}

/** Rolling VWAP over `period` bars using typical price. */
export function vwap(b: OHLCV, period = 20): number[] {
  const out = nan(b.c.length);
  const p = win(period, b.c.length);
  if (p === null) return out;
  period = p;
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < b.c.length; i++) {
    const tp = (b.h[i] + b.l[i] + b.c[i]) / 3;
    pv += tp * b.v[i];
    vol += b.v[i];
    if (i >= period) {
      const tpo = (b.h[i - period] + b.l[i - period] + b.c[i - period]) / 3;
      pv -= tpo * b.v[i - period];
      vol -= b.v[i - period];
    }
    if (i >= period - 1) out[i] = vol > 0 ? pv / vol : b.c[i];
  }
  return out;
}

/** Donchian channel over the previous `period` bars (excludes the current bar, so breakouts are detectable). */
export function donchian(b: OHLCV, period = 20) {
  const upper = highest(b.h, period, true);
  const lower = lowest(b.l, period, true);
  return { upper, lower, middle: upper.map((u, i) => (u + lower[i]) / 2) };
}

export function keltner(b: OHLCV, emaPeriod = 20, atrPeriod = 10, mult = 2) {
  const mid = ema(b.c, emaPeriod);
  const a = atr(b, atrPeriod);
  return { upper: mid.map((m, i) => m + mult * a[i]), middle: mid, lower: mid.map((m, i) => m - mult * a[i]) };
}

export const roc = (c: number[], period = 10) => {
  const p = win(period, c.length) ?? Infinity;
  return c.map((v, i) => (i < p ? NaN : (100 * (v - c[i - p])) / c[i - p]));
};

export function williamsR(b: OHLCV, period = 14): number[] {
  const hh = highest(b.h, period);
  const ll = lowest(b.l, period);
  return b.c.map((c, i) => (hh[i] === ll[i] ? -50 : (-100 * (hh[i] - c)) / (hh[i] - ll[i])));
}

export function mfi(b: OHLCV, period = 14): number[] {
  period = win(period, b.c.length) ?? Infinity;
  const tp = b.c.map((c, i) => (b.h[i] + b.l[i] + c) / 3);
  const out = nan(tp.length);
  for (let i = period; i < tp.length; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const flow = tp[j] * b.v[j];
      if (tp[j] > tp[j - 1]) pos += flow;
      else if (tp[j] < tp[j - 1]) neg += flow;
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}

export function supertrend(b: OHLCV, period = 10, mult = 3) {
  const a = atr(b, period);
  const n = b.c.length;
  const line = nan(n);
  const dir = nan(n);
  let upper = NaN;
  let lower = NaN;
  let d = 1;
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(a[i])) continue;
    const hl2 = (b.h[i] + b.l[i]) / 2;
    const bu = hl2 + mult * a[i];
    const bl = hl2 - mult * a[i];
    const prevC = i > 0 ? b.c[i - 1] : b.c[i];
    upper = Number.isNaN(upper) || bu < upper || prevC > upper ? bu : upper;
    lower = Number.isNaN(lower) || bl > lower || prevC < lower ? bl : lower;
    if (d === 1 && b.c[i] < lower) d = -1;
    else if (d === -1 && b.c[i] > upper) d = 1;
    dir[i] = d;
    line[i] = d === 1 ? lower : upper;
  }
  return { value: line, direction: dir };
}

export function psar(b: OHLCV, step = 0.02, max = 0.2): number[] {
  const n = b.c.length;
  const out = nan(n);
  if (n < 2) return out;
  let long = b.c[1] >= b.c[0];
  let sar = long ? b.l[0] : b.h[0];
  let ep = long ? b.h[1] : b.l[1];
  let af = step;
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (long) {
      sar = Math.min(sar, b.l[i - 1], i > 1 ? b.l[i - 2] : b.l[i - 1]);
      if (b.l[i] < sar) {
        long = false;
        sar = ep;
        ep = b.l[i];
        af = step;
      } else if (b.h[i] > ep) {
        ep = b.h[i];
        af = Math.min(af + step, max);
      }
    } else {
      sar = Math.max(sar, b.h[i - 1], i > 1 ? b.h[i - 2] : b.h[i - 1]);
      if (b.h[i] > sar) {
        long = true;
        sar = ep;
        ep = b.h[i];
        af = step;
      } else if (b.l[i] < ep) {
        ep = b.l[i];
        af = Math.min(af + step, max);
      }
    }
    out[i] = sar;
  }
  return out;
}

export function zscore(c: number[], period = 20): number[] {
  const m = sma(c, period);
  const sd = stdev(c, period);
  return c.map((v, i) => (sd[i] === 0 ? 0 : (v - m[i]) / sd[i]));
}

// ---------------------------------------------------------------------------
// Registry used by the rule builder, chart and engine.
// ---------------------------------------------------------------------------

export interface ParamDef {
  key: string;
  label: string;
  default: number;
  min: number;
  max: number;
  step: number;
}

export interface IndicatorDef {
  id: string;
  label: string;
  description: string;
  params: ParamDef[];
  outputs: string[];
  /** Plot over price (overlay) or in its own pane. */
  pane: 'overlay' | 'separate';
  /** Fixed reference levels for oscillators. */
  levels?: number[];
  compute: (b: OHLCV, p: number[]) => Record<string, number[]>;
}

const P = (key: string, label: string, def: number, min: number, max: number, step = 1): ParamDef => ({ key, label, default: def, min, max, step });

export const INDICATORS: IndicatorDef[] = [
  { id: 'SMA', label: 'SMA', description: 'Simple moving average', params: [P('period', 'Period', 50, 2, 400)], outputs: ['value'], pane: 'overlay', compute: (b, [n]) => ({ value: sma(b.c, n) }) },
  { id: 'EMA', label: 'EMA', description: 'Exponential moving average', params: [P('period', 'Period', 21, 2, 400)], outputs: ['value'], pane: 'overlay', compute: (b, [n]) => ({ value: ema(b.c, n) }) },
  { id: 'WMA', label: 'WMA', description: 'Weighted moving average', params: [P('period', 'Period', 20, 2, 400)], outputs: ['value'], pane: 'overlay', compute: (b, [n]) => ({ value: wma(b.c, n) }) },
  {
    id: 'BB',
    label: 'Bollinger Bands',
    description: 'SMA ± k standard deviations',
    params: [P('period', 'Period', 20, 2, 200), P('mult', 'Std dev', 2, 0.5, 5, 0.1)],
    outputs: ['upper', 'middle', 'lower', 'percentB', 'width'],
    pane: 'overlay',
    compute: (b, [n, k]) => bollinger(b.c, n, k),
  },
  {
    id: 'KC',
    label: 'Keltner Channel',
    description: 'EMA ± k × ATR',
    params: [P('ema', 'EMA period', 20, 2, 200), P('atr', 'ATR period', 10, 2, 100), P('mult', 'Multiplier', 2, 0.5, 5, 0.1)],
    outputs: ['upper', 'middle', 'lower'],
    pane: 'overlay',
    compute: (b, [e, a, m]) => keltner(b, e, a, m),
  },
  {
    id: 'DC',
    label: 'Donchian Channel',
    description: 'Highest high / lowest low of the previous N bars',
    params: [P('period', 'Period', 20, 2, 300)],
    outputs: ['upper', 'lower', 'middle'],
    pane: 'overlay',
    compute: (b, [n]) => donchian(b, n),
  },
  { id: 'VWAP', label: 'Rolling VWAP', description: 'Volume-weighted average price over N bars', params: [P('period', 'Period', 20, 2, 300)], outputs: ['value'], pane: 'overlay', compute: (b, [n]) => ({ value: vwap(b, n) }) },
  {
    id: 'ST',
    label: 'Supertrend',
    description: 'ATR trailing trend line; direction is +1 (up) or -1 (down)',
    params: [P('period', 'ATR period', 10, 2, 100), P('mult', 'Multiplier', 3, 0.5, 10, 0.1)],
    outputs: ['value', 'direction'],
    pane: 'overlay',
    compute: (b, [n, m]) => supertrend(b, n, m),
  },
  {
    id: 'PSAR',
    label: 'Parabolic SAR',
    description: 'Stop-and-reverse trailing points',
    params: [P('step', 'Step', 0.02, 0.005, 0.1, 0.005), P('max', 'Max', 0.2, 0.05, 0.5, 0.01)],
    outputs: ['value'],
    pane: 'overlay',
    compute: (b, [s, m]) => ({ value: psar(b, s, m) }),
  },
  { id: 'RSI', label: 'RSI', description: "Wilder's relative strength index (0–100)", params: [P('period', 'Period', 14, 2, 100)], outputs: ['value'], pane: 'separate', levels: [30, 70], compute: (b, [n]) => ({ value: rsi(b.c, n) }) },
  {
    id: 'MACD',
    label: 'MACD',
    description: 'EMA(fast) − EMA(slow), with signal line',
    params: [P('fast', 'Fast', 12, 2, 100), P('slow', 'Slow', 26, 3, 200), P('signal', 'Signal', 9, 2, 50)],
    outputs: ['macd', 'signal', 'hist'],
    pane: 'separate',
    levels: [0],
    compute: (b, [f, s, g]) => macd(b.c, f, s, g),
  },
  {
    id: 'STOCH',
    label: 'Stochastic',
    description: 'Slow stochastic %K / %D (0–100)',
    params: [P('k', '%K period', 14, 2, 100), P('d', '%D period', 3, 1, 20), P('smooth', 'Smoothing', 3, 1, 20)],
    outputs: ['k', 'd'],
    pane: 'separate',
    levels: [20, 80],
    compute: (b, [k, d, s]) => stochastic(b, k, d, s),
  },
  {
    id: 'ADX',
    label: 'ADX / DMI',
    description: 'Trend strength (ADX) and direction (+DI / −DI)',
    params: [P('period', 'Period', 14, 2, 100)],
    outputs: ['adx', 'plusDI', 'minusDI'],
    pane: 'separate',
    levels: [25],
    compute: (b, [n]) => adx(b, n),
  },
  { id: 'ATR', label: 'ATR', description: 'Average true range (volatility, in price units)', params: [P('period', 'Period', 14, 2, 100)], outputs: ['value'], pane: 'separate', compute: (b, [n]) => ({ value: atr(b, n) }) },
  {
    id: 'ATRP',
    label: 'ATR %',
    description: 'ATR as a percentage of price',
    params: [P('period', 'Period', 14, 2, 100)],
    outputs: ['value'],
    pane: 'separate',
    compute: (b, [n]) => {
      const a = atr(b, n);
      return { value: a.map((x, i) => (100 * x) / b.c[i]) };
    },
  },
  { id: 'CCI', label: 'CCI', description: 'Commodity channel index', params: [P('period', 'Period', 20, 2, 100)], outputs: ['value'], pane: 'separate', levels: [-100, 100], compute: (b, [n]) => ({ value: cci(b, n) }) },
  { id: 'ROC', label: 'Rate of change', description: 'Percent change over N bars', params: [P('period', 'Period', 10, 1, 300)], outputs: ['value'], pane: 'separate', levels: [0], compute: (b, [n]) => ({ value: roc(b.c, n) }) },
  { id: 'WILLR', label: 'Williams %R', description: 'Position within the N-bar range (−100–0)', params: [P('period', 'Period', 14, 2, 100)], outputs: ['value'], pane: 'separate', levels: [-80, -20], compute: (b, [n]) => ({ value: williamsR(b, n) }) },
  { id: 'MFI', label: 'Money flow index', description: 'Volume-weighted RSI (0–100)', params: [P('period', 'Period', 14, 2, 100)], outputs: ['value'], pane: 'separate', levels: [20, 80], compute: (b, [n]) => ({ value: mfi(b, n) }) },
  { id: 'ZSCORE', label: 'Z-score', description: 'Std devs of close from its N-bar mean', params: [P('period', 'Period', 20, 2, 300)], outputs: ['value'], pane: 'separate', levels: [-2, 0, 2], compute: (b, [n]) => ({ value: zscore(b.c, n) }) },
  { id: 'OBV', label: 'On-balance volume', description: 'Cumulative signed volume', params: [], outputs: ['value'], pane: 'separate', compute: (b) => ({ value: obv(b) }) },
  { id: 'VOLSMA', label: 'Volume SMA', description: 'Average volume over N bars', params: [P('period', 'Period', 20, 2, 200)], outputs: ['value'], pane: 'separate', compute: (b, [n]) => ({ value: sma(b.v, n) }) },
];

/**
 * Null-prototype lookup, so ids such as "constructor" or "__proto__" from a share link or a
 * hand-edited file resolve to undefined instead of an inherited Object.prototype member.
 */
export const INDICATOR_MAP: Record<string, IndicatorDef> = Object.assign(Object.create(null) as Record<string, IndicatorDef>, Object.fromEntries(INDICATORS.map((d) => [d.id, d])));

export const isIndicatorId = (id: unknown): id is string => typeof id === 'string' && Object.hasOwn(INDICATOR_MAP, id);
