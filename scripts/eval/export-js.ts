/**
 * Writes what the app computes, for the independent Python reference to check:
 *  - every indicator output, at its default settings and at a second, non-default setting;
 *  - for each engine strategy: the entry and exit signals per bar, the trades and the equity curve;
 *  - the headline statistics for each run.
 * Output goes to .cache/eval/js/<TICKER>.{json,bin} (gitignored).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INDICATORS } from '../../src/core/indicators';
import { runBacktest } from '../../src/core/engine';
import { computeStats } from '../../src/core/metrics';
import { evalGroup, SeriesCache } from '../../src/core/strategy';
import { CACHE, ensureDir, loadCached, log, quick } from './common';
import { ENGINE_STRATEGIES } from './strategies';
import { UNIVERSE } from './universe';

/** A second parameter set per indicator, away from the defaults, so the check is not tuned to them. */
export const ALT_PARAMS: Record<string, number[]> = {
  SMA: [7], EMA: [50], WMA: [9], BB: [10, 1.5], KC: [30, 14, 1.5], DC: [55], VWAP: [10], ST: [7, 2], PSAR: [0.01, 0.1],
  RSI: [2], MACD: [5, 35, 5], STOCH: [5, 3, 1], ADX: [7], ATR: [5], ATRP: [20], CCI: [14], ROC: [1], WILLR: [28], MFI: [5],
  ZSCORE: [50], OBV: [], VOLSMA: [50],
};

const out = ensureDir(join(CACHE, 'js'));
const tickers = quick ? UNIVERSE.slice(0, 8) : UNIVERSE;
for (const u of tickers) {
  const bars = loadCached(u.s);
  if (!bars) continue;
  const n = bars.c.length;
  const chunks: Float64Array[] = [];
  let offset = 0;
  const put = (arr: ArrayLike<number>) => {
    const f = Float64Array.from(arr as ArrayLike<number>);
    chunks.push(f);
    const at = offset;
    offset += f.length;
    return at;
  };
  const series: { id: string; params: number[]; output: string; at: number }[] = [];
  for (const def of INDICATORS) {
    for (const params of [def.params.map((p) => p.default), ALT_PARAMS[def.id]]) {
      const r = def.compute(bars, params);
      for (const o of def.outputs) series.push({ id: def.id, params, output: o, at: put(r[o]) });
    }
  }
  const runs = ENGINE_STRATEGIES.map(({ id, strategy }) => {
    const cache = new SeriesCache(bars);
    const entry = new Array<number>(n);
    const exit = new Array<number>(n);
    for (let t = 0; t < n; t++) {
      entry[t] = evalGroup(cache, strategy.entry, t) ? 1 : 0;
      exit[t] = evalGroup(cache, strategy.exit, t) ? 1 : 0;
    }
    const r = runBacktest(bars, strategy, { cache, initialCapital: 10_000 });
    const st = computeStats(r, bars.d);
    return {
      id,
      strategy,
      entryAt: put(entry),
      exitAt: put(exit),
      equityAt: put(r.equity),
      trades: r.trades,
      stats: st,
    };
  });
  const buf = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer)));
  writeFileSync(join(out, `${u.s}.bin`), buf);
  writeFileSync(join(out, `${u.s}.json`), JSON.stringify({ symbol: u.s, n, series, runs }));
  log(`exported ${u.s}`);
}
