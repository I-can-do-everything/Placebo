/**
 * Null and planted-edge data for checking the statistics.
 *
 * shuffleBars: rebuilds a price history from the ticker's own days in random order. Each day
 * keeps its open, high, low and close relative to the previous close, and its volume, so the
 * series has the real distribution of daily moves, gaps and ranges, and the same overall drift,
 * but yesterday tells you nothing about tomorrow. No rule can have a timing edge on it.
 */
import type { Bars } from '../../src/core/engine';

export function shuffleBars(b: Bars, rand: () => number, opts: { zeroDrift?: boolean } = {}): Bars {
  const n = b.c.length;
  // With zeroDrift every day's prices are scaled so the average close-to-close return is exactly
  // zero: then no strategy, long or short, has a true Sharpe ratio above zero.
  let shift = 0;
  if (opts.zeroDrift) {
    for (let i = 1; i < n; i++) shift += b.c[i] / b.c[i - 1] - 1;
    shift /= n - 1;
  }
  const idx = Array.from({ length: n - 1 }, (_, i) => i + 1);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const out: Bars = { d: b.d.slice(), o: [b.o[0]], h: [b.h[0]], l: [b.l[0]], c: [b.c[0]], v: [b.v[0]] };
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const pc = out.c[k];
    const k0 = b.c[i] / b.c[i - 1];
    const base = (b.c[i - 1] * k0) / (k0 - shift); // scales the whole day so its close-to-close return drops by `shift`
    out.o.push((pc * b.o[i]) / base);
    out.h.push((pc * b.h[i]) / base);
    out.l.push((pc * b.l[i]) / base);
    out.c.push((pc * b.c[i]) / base);
    out.v.push(b.v[i]);
  }
  return out;
}

/**
 * Replaces volume with a uniform random number per day, so a rule such as "volume is below 0.05"
 * becomes a coin flip that fires on about 5% of days. Prices are untouched. Only used by the
 * harness; no indicator in these strategies reads volume.
 */
export function coinVolume(b: Bars, rand: () => number): Bars {
  return { ...b, v: b.c.map(() => rand()) };
}

/**
 * Coin flips with a planted edge: on each day a would-be entry (probability q) is kept only if,
 * with probability `edge`, the trade from the next open to the open `hold` days later goes the
 * strategy's way; otherwise it is kept regardless. edge = 0 is a pure coin flip.
 */
export function informedVolume(b: Bars, rand: () => number, q: number, edge: number, hold: number, dir: 1 | -1): Bars {
  const n = b.c.length;
  const v = new Array<number>(n).fill(1);
  for (let t = 0; t < n - 1 - hold; t++) {
    if (rand() >= q) continue;
    const fwd = b.o[t + 1 + hold] / b.o[t + 1] - 1;
    if (rand() < edge && dir * fwd <= 0) continue;
    v[t] = 0; // "volume is below 0.5" fires
  }
  return { ...b, v };
}
