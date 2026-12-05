/**
 * Event-driven, bar-by-bar backtester.
 *
 * Execution model (no look-ahead):
 *  - Rules are evaluated on the CLOSE of bar t.
 *  - Orders fill at the OPEN of bar t+1, adjusted for slippage.
 *  - Stops and targets are checked intrabar with the high and low. A gap through
 *    a stop fills at the open. If stop and target hit the same bar, the stop wins
 *    (conservative).
 *  - A position still open at the end is closed at the final close and flagged.
 *  - A short whose losses use up all the equity is closed at that day's close (a margin call),
 *    and an account with nothing left opens no further trades.
 */
import type { OHLCV } from './indicators';
import { evalGroup, SeriesCache, type Strategy } from './strategy';

export interface Bars extends OHLCV {
  /** Bar times as days since 1970-01-01 in market time; fractional for intraday bars. */
  d: number[];
  /** Bar size, such as "1d" (assumed when absent), "1wk" or "1h". The engine only counts bars. */
  interval?: string;
}

export type ExitReason = 'signal' | 'stop' | 'target' | 'trailing' | 'time' | 'end' | 'ruin';

export interface Trade {
  side: 'long' | 'short';
  entryIndex: number;
  exitIndex: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  pnl: number;
  /** Return on the capital committed to the trade, after costs. */
  returnPct: number;
  bars: number;
  reason: ExitReason;
  /** Maximum adverse excursion (as a fraction of entry). */
  mae: number;
  /** Maximum favorable excursion. */
  mfe: number;
}

export interface BacktestResult {
  start: number;
  end: number;
  equity: number[];
  /** Buy & hold equity on the same window. */
  benchmark: number[];
  trades: Trade[];
  /** Position state per bar (1 long, -1 short, 0 flat), indexed from start. */
  position: number[];
}

export interface RunOptions {
  initialCapital?: number;
  start?: number;
  end?: number;
  cache?: SeriesCache;
}

export function runBacktest(bars: Bars, strategy: Strategy, opts: RunOptions = {}): BacktestResult {
  const cache = opts.cache ?? new SeriesCache(bars);
  const start = Math.max(0, opts.start ?? 0);
  const end = Math.min(bars.c.length, opts.end ?? bars.c.length);
  const cap0 = opts.initialCapital ?? 10_000;
  const dir = strategy.side === 'long' ? 1 : -1;
  const slip = strategy.costs.slippageBps / 10_000;
  const comm = strategy.costs.commissionBps / 10_000;
  const size = Math.min(Math.max(strategy.sizePct, 1), 100) / 100;
  const { stopLossPct, takeProfitPct, trailingStopPct, maxBars } = strategy.risk;

  let cash = cap0;
  let qty = 0; // signed
  let entryPrice = 0;
  let entryIndex = -1;
  let entryCost = 0;
  let extreme = 0; // best price since entry (high for long, low for short)
  let worst = 0;
  let pending: 'enter' | 'exit' | null = null;
  let exitReasonPending: ExitReason = 'signal';

  const equity: number[] = [];
  const benchmark: number[] = [];
  const position: number[] = [];
  const trades: Trade[] = [];

  const open = (t: number) => {
    const px = bars.o[t] * (1 + dir * slip);
    const eq = cash;
    const notional = eq * size;
    const fee = notional * comm;
    const q = (notional - fee) / px;
    qty = dir * q;
    cash -= notional;
    entryPrice = px;
    entryIndex = t;
    entryCost = notional;
    // start from the fill: the entry bar's high/low may have printed before we were filled
    extreme = px;
    worst = px;
  };

  const close = (t: number, rawPrice: number, reason: ExitReason) => {
    const px = rawPrice * (1 - dir * slip);
    const q = Math.abs(qty);
    const gross = dir === 1 ? q * px : q * (2 * entryPrice - px); // short: profit when price falls
    const fee = q * px * comm;
    const proceeds = gross - fee;
    cash += proceeds;
    // The exit itself is part of the excursion: a trade stopped out at -8% went at least that far
    // against us, even if no earlier bar's low did. (The final close is passed pre-grossed for slippage.)
    const mkt = reason === 'end' ? px : rawPrice;
    worst = dir === 1 ? Math.min(worst, mkt) : Math.max(worst, mkt);
    extreme = dir === 1 ? Math.max(extreme, mkt) : Math.min(extreme, mkt);
    trades.push({
      side: strategy.side,
      entryIndex,
      exitIndex: t,
      entryPrice,
      exitPrice: px,
      qty: q,
      pnl: proceeds - entryCost,
      returnPct: proceeds / entryCost - 1,
      bars: t - entryIndex,
      reason,
      mae: dir === 1 ? worst / entryPrice - 1 : entryPrice / worst - 1,
      mfe: dir === 1 ? extreme / entryPrice - 1 : entryPrice / extreme - 1,
    });
    qty = 0;
    entryIndex = -1;
  };

  const markToMarket = (t: number) => {
    if (qty === 0) return cash;
    const q = Math.abs(qty);
    return cash + (dir === 1 ? q * bars.c[t] : q * (2 * entryPrice - bars.c[t]));
  };

  const bhQty = cap0 / bars.o[start];

  for (let t = start; t < end; t++) {
    // 1) fill orders generated at the previous close
    if (pending === 'exit' && qty !== 0) close(t, bars.o[t], exitReasonPending);
    // An account with nothing left (a short can lose more than it put up) cannot open a trade.
    if (pending === 'enter' && qty === 0 && cash > 0) open(t);
    pending = null;

    // 2) intrabar risk management
    if (qty !== 0) {
      const o = bars.o[t];
      const h = bars.h[t];
      const l = bars.l[t];
      let stop = NaN;
      let stopReason: ExitReason = 'stop';
      if (stopLossPct != null) stop = entryPrice * (1 - (dir * stopLossPct) / 100);
      if (trailingStopPct != null) {
        const trail = extreme * (1 - (dir * trailingStopPct) / 100);
        if (Number.isNaN(stop) || (dir === 1 ? trail > stop : trail < stop)) {
          stop = trail;
          stopReason = 'trailing';
        }
      }
      const target = takeProfitPct != null ? entryPrice * (1 + (dir * takeProfitPct) / 100) : NaN;
      const hitStop = !Number.isNaN(stop) && (dir === 1 ? l <= stop : h >= stop);
      const hitTarget = !Number.isNaN(target) && (dir === 1 ? h >= target : l <= target);
      if (hitStop) {
        const gapped = dir === 1 ? o <= stop : o >= stop;
        close(t, gapped ? o : stop, stopReason);
      } else if (hitTarget) {
        const gapped = dir === 1 ? o >= target : o <= target;
        close(t, gapped ? o : target, 'target');
      } else {
        extreme = dir === 1 ? Math.max(extreme, h) : Math.min(extreme, l);
        worst = dir === 1 ? Math.min(worst, l) : Math.max(worst, h);
      }
    }

    // 3) signals on the close (never on the final bar: nothing to fill against)
    if (t < end - 1) {
      if (qty !== 0) {
        if (maxBars != null && t - entryIndex + 1 >= maxBars) {
          pending = 'exit';
          exitReasonPending = 'time';
        } else if (evalGroup(cache, strategy.exit, t)) {
          pending = 'exit';
          exitReasonPending = 'signal';
        }
      } else if (cash > 0 && evalGroup(cache, strategy.entry, t)) {
        pending = 'enter';
      }
    }

    // A short that has lost all the capital is closed at the close, as a broker's margin call would.
    if (qty !== 0 && markToMarket(t) <= 0) {
      close(t, bars.c[t], 'ruin');
      pending = null;
    }

    equity.push(markToMarket(t));
    benchmark.push(bhQty * bars.c[t]);
    position.push(qty === 0 ? 0 : dir);
  }
  if (qty !== 0) {
    close(end - 1, bars.c[end - 1] / (1 - dir * slip), 'end');
    equity[equity.length - 1] = cash;
  }
  return { start, end, equity, benchmark, trades, position };
}
