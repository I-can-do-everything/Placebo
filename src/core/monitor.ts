/**
 * The live signal monitor: where the rules stand at the latest bar.
 *
 * It replays the strategy with the same engine as the backtest, so "in a position now" means
 * exactly what the backtest would hold at the latest bar, and the signal read at the latest close is
 * the order the engine would fill at the next open. On top of that it asks, for each condition,
 * how far the price would have to move to change it: the close is moved up and down (with the
 * bar's high and low stretched to include it) until the condition flips, and the nearest flip is
 * found by bisection.
 */
import { runBacktest, type Bars, type ExitReason } from './engine';
import { evalCondition, evalGroup, SeriesCache, type Condition, type Strategy } from './strategy';

// ---------------------------------------------------------------------------
// Bringing a history up to date
// ---------------------------------------------------------------------------

const minuteOf = (d: number) => Math.round(d * 1440);

/**
 * Replaces the tail of `history` with `recent`, from the first bar the two share. When the two
 * disagree on that shared close, because a dividend went ex or the shares split after the history
 * was saved, the older history is rescaled to the recent bars rather than the other way round. The
 * recent bars and the live quote are on the provider's current basis, so after the join the latest
 * price, the last close, stops, targets and every distance quoted from them are all on one basis.
 * Volumes are kept as they are. Returns null when the two do not overlap, which happens when the
 * history is older than the recent window.
 */
export function spliceRecent<T extends Bars>(history: T, recent: Bars): T | null {
  if (!recent.d.length) return history;
  if (!history.d.length) return null;
  const at = new Map<number, number>();
  const firstRecent = minuteOf(recent.d[0]);
  for (let i = history.d.length - 1; i >= 0 && minuteOf(history.d[i]) >= firstRecent; i--) at.set(minuteOf(history.d[i]), i);
  let j0 = -1;
  let i0 = -1;
  for (let j = 0; j < recent.d.length; j++) {
    const i = at.get(minuteOf(recent.d[j]));
    if (i != null) {
      i0 = i;
      j0 = j;
      break;
    }
  }
  if (j0 < 0) return null;
  // Factor that takes the history onto the recent bars' basis.
  const k = history.c[i0] > 0 && recent.c[j0] > 0 ? recent.c[j0] / history.c[i0] : 1;
  const same = Math.abs(k - 1) < 1e-9;
  const head = (a: number[]) => (same ? a.slice(0, i0) : a.slice(0, i0).map((x) => x * k));
  const out = { ...history, d: history.d.slice(0, i0), o: head(history.o), h: head(history.h), l: head(history.l), c: head(history.c), v: history.v.slice(0, i0) };
  for (let j = j0; j < recent.d.length; j++) {
    out.d.push(recent.d[j]);
    out.o.push(recent.o[j]);
    out.h.push(recent.h[j]);
    out.l.push(recent.l[j]);
    out.c.push(recent.c[j]);
    out.v.push(recent.v[j]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Market hours and whether the latest bar is finished
// ---------------------------------------------------------------------------

export interface SessionInfo {
  /** Unix seconds now. */
  now: number;
  /** Regular session of the latest or upcoming trading day, Unix seconds. */
  session: { start: number; end: number } | null;
  /** Seconds to add to UTC for the exchange's clock. */
  utcOffset: number;
  /** Trades around the clock (crypto). */
  alwaysOpen: boolean;
}

export const marketOpen = (s: SessionInfo) => s.alwaysOpen || (s.session != null && s.now >= s.session.start && s.now < s.session.end);

/** Local day number of a Unix time. */
const localDay = (unix: number, off: number) => Math.floor((unix + off) / 86400);
/** Monday-based week key of a day number (1970-01-01 was a Thursday). */
const weekOf = (day: number) => day - ((day + 3) % 7);
const monthOf = (day: number) => {
  const dt = new Date(day * 86_400_000);
  return dt.getUTCFullYear() * 12 + dt.getUTCMonth();
};
const weekday = (day: number) => (day + 4) % 7; // 0 Sunday … 6 Saturday

/**
 * Whether the latest bar of a series is finished. `lastDay` is the time of the latest underlying
 * bar (local days; fractional for hours), and `interval` the bar size the rules read. A daily bar
 * is still forming while its session trades; a weekly or monthly bar until the last trading day of
 * its week or month has closed (holidays are not known, so a week that ends on a holiday Friday
 * reads as forming until the weekend).
 */
export function lastBarFinal(interval: string, lastDay: number, s: SessionInfo): boolean {
  const today = localDay(s.now, s.utcOffset);
  const nowLocal = (s.now + s.utcOffset) / 86400;
  const open = marketOpen(s);
  const sessionDay = s.session ? localDay(s.session.start, s.utcOffset) : null;
  // The latest day's bar is still forming while its session trades.
  const dayForming = s.alwaysOpen ? Math.floor(lastDay) >= today : open && sessionDay === Math.floor(lastDay);
  if (interval === '1h') return !(nowLocal < lastDay + 1 / 24 && (s.alwaysOpen || open));
  if (interval === '1wk' || interval === '1mo') {
    if (dayForming) return false;
    const same = interval === '1wk' ? weekOf(today) === weekOf(Math.floor(lastDay)) : monthOf(today) === monthOf(Math.floor(lastDay));
    if (!same) return true;
    if (s.alwaysOpen) return false;
    // Any weekday left in this week or month after today means more trading to come.
    for (let d = today + 1; ; d++) {
      const stillIn = interval === '1wk' ? weekOf(d) === weekOf(today) : monthOf(d) === monthOf(today);
      if (!stillIn) return true;
      const wd = weekday(d);
      if (wd !== 0 && wd !== 6) return false;
    }
  }
  return !dayForming;
}

// ---------------------------------------------------------------------------
// Where the rules stand
// ---------------------------------------------------------------------------

export interface OpenPosition {
  side: 'long' | 'short';
  entryIndex: number;
  /** Fill price, after slippage. */
  entryPrice: number;
  /** Bars since the entry fill, counting the entry bar. */
  barsHeld: number;
  /** Price change in the position's favour since the entry fill, before exit costs. */
  gain: number;
  /** The nearest protective exit price, if any: stop loss or trailing stop, whichever is tighter. */
  stop: { price: number; kind: 'stop' | 'trailing' } | null;
  target: number | null;
  /** Bars left before the time limit closes the trade, if one is set. */
  barsLeft: number | null;
}

export interface SignalEvent {
  kind: 'entry' | 'exit';
  reason: ExitReason | 'signal';
  /** The bar whose close (or intrabar move, for stops and targets) caused it. */
  signalIndex: number;
  /** The bar it filled on. */
  fillIndex: number;
  price: number;
}

export interface MonitorState {
  position: OpenPosition | null;
  /** The latest entry or exit the engine made. */
  lastEvent: SignalEvent | null;
  /** The order the latest close gives, to be filled at the next bar's open. */
  pending: { kind: 'entry' | 'exit'; reason: 'signal' | 'time' } | null;
  /** True when the account has nothing left to trade with (a short that lost everything). */
  ruined: boolean;
}

/**
 * Replays the strategy from `start` to the latest bar and reads the state the engine would carry
 * into the next bar. The engine never reads signals on the final bar (there is nothing to fill them
 * on), so that last step is done here exactly as the engine does it on every other bar.
 */
export function monitorState(bars: Bars, strategy: Strategy, start = 0, cache = new SeriesCache(bars)): MonitorState {
  const n = bars.c.length;
  const r = runBacktest(bars, strategy, { start, cache });
  const t = n - 1;
  const dir = strategy.side === 'long' ? 1 : -1;
  const events: (SignalEvent & { order: number })[] = [];
  let position: OpenPosition | null = null;
  for (const tr of r.trades) {
    events.push({ kind: 'entry', reason: 'signal', signalIndex: tr.entryIndex - 1, fillIndex: tr.entryIndex, price: tr.entryPrice, order: tr.entryIndex * 3 + 1 });
    if (tr.reason === 'end') {
      const { stopLossPct, trailingStopPct, takeProfitPct, maxBars } = strategy.risk;
      let extreme = tr.entryPrice;
      for (let i = tr.entryIndex; i <= t; i++) extreme = dir === 1 ? Math.max(extreme, bars.h[i]) : Math.min(extreme, bars.l[i]);
      let stop: OpenPosition['stop'] = stopLossPct != null ? { price: tr.entryPrice * (1 - (dir * stopLossPct) / 100), kind: 'stop' } : null;
      if (trailingStopPct != null) {
        const trail = extreme * (1 - (dir * trailingStopPct) / 100);
        if (!stop || (dir === 1 ? trail > stop.price : trail < stop.price)) stop = { price: trail, kind: 'trailing' };
      }
      const held = t - tr.entryIndex + 1;
      position = {
        side: strategy.side,
        entryIndex: tr.entryIndex,
        entryPrice: tr.entryPrice,
        barsHeld: held,
        gain: dir * (bars.c[t] / tr.entryPrice - 1),
        stop,
        target: takeProfitPct != null ? tr.entryPrice * (1 + (dir * takeProfitPct) / 100) : null,
        barsLeft: maxBars != null ? Math.max(0, maxBars - held) : null,
      };
      continue;
    }
    const atOpen = tr.reason === 'signal' || tr.reason === 'time';
    events.push({
      kind: 'exit',
      reason: tr.reason,
      signalIndex: atOpen ? tr.exitIndex - 1 : tr.exitIndex,
      fillIndex: tr.exitIndex,
      price: tr.exitPrice,
      order: tr.exitIndex * 3 + (atOpen ? 0 : 2),
    });
  }
  events.sort((a, b) => a.order - b.order);
  const last = events.at(-1);
  const lastEvent = last ? { kind: last.kind, reason: last.reason, signalIndex: last.signalIndex, fillIndex: last.fillIndex, price: last.price } : null;
  const ruined = (r.equity.at(-1) ?? 1) <= 0;

  let pending: MonitorState['pending'] = null;
  if (n > 0 && t >= start) {
    if (position) {
      if (strategy.risk.maxBars != null && t - position.entryIndex + 1 >= strategy.risk.maxBars) pending = { kind: 'exit', reason: 'time' };
      else if (evalGroup(cache, strategy.exit, t)) pending = { kind: 'exit', reason: 'signal' };
    } else if (!ruined && evalGroup(cache, strategy.entry, t)) pending = { kind: 'entry', reason: 'signal' };
  }
  return { position, lastEvent, pending, ruined };
}

/** A short key for the state, to notice when it changes between two checks. */
export const stateKey = (s: MonitorState) => `${s.position ? s.position.side : 'flat'}|${s.pending ? `${s.pending.kind}-${s.pending.reason}` : ''}`;

// ---------------------------------------------------------------------------
// How close each condition is
// ---------------------------------------------------------------------------

export interface ConditionDistance {
  group: 'entry' | 'exit';
  index: number;
  condition: Condition;
  /** Whether the condition holds on the latest bar. */
  now: boolean;
  /** Its two sides on the latest bar (NaN while an indicator is warming up). */
  left: number;
  right: number;
  /**
   * Whether it would hold on the bar being judged if that bar closed at today's price: the latest
   * bar itself while it is still forming, otherwise a next bar that opens and closes at that price.
   */
  base: boolean;
  /** The nearest close that would change `base`, with its change from the current price. */
  flip: { price: number; change: number } | null;
  /** False when no close within the searched range moves either side (a volume rule, say). */
  priceDependent: boolean;
}

const SEARCH_STEPS = (() => {
  const out: number[] = [];
  for (let s = 0.001; s < 0.3; s *= 1.35) out.push(s);
  out.push(0.3);
  return out;
})();

/** The furthest price move, as a fraction, that the flip search looks at. */
export const SEARCH_RANGE = 0.3;

/**
 * For each entry and exit condition, the nearest close that would change it.
 *
 * `forming` says the latest bar is still trading: its close is moved and its high and low stretched
 * to include the new price. Otherwise a next bar is imagined that opens at the latest close and
 * closes at the tested price, with the same volume. Everything else in the history stays as it is.
 */
export function conditionDistances(bars: Bars, strategy: Strategy, forming: boolean): ConditionDistance[] {
  const n = bars.c.length;
  if (n < 2) return [];
  const t = forming ? n - 1 : n;
  const base = bars.c[n - 1];
  const work: Bars = {
    ...bars,
    d: forming ? bars.d : [...bars.d, bars.d[n - 1] + 1],
    o: forming ? bars.o : [...bars.o, base],
    h: [...bars.h, ...(forming ? [] : [base])],
    l: [...bars.l, ...(forming ? [] : [base])],
    c: [...bars.c, ...(forming ? [] : [base])],
    v: forming ? bars.v : [...bars.v, bars.v[n - 1]],
  };
  const h0 = work.h[t];
  const l0 = work.l[t];
  const at = (x: number) => {
    work.c[t] = x;
    work.h[t] = Math.max(h0, x);
    work.l[t] = Math.min(l0, x);
    return new SeriesCache(work);
  };
  const latest = new SeriesCache(bars);
  const value = (c: SeriesCache, o: Condition['left'], i: number) => {
    const s = c.get(o);
    return typeof s === 'number' ? s : s[i];
  };

  const out: ConditionDistance[] = [];
  for (const group of ['entry', 'exit'] as const)
    strategy[group].rules.forEach((condition, index) => {
      const truth = (x: number) => evalCondition(at(x), condition, t);
      const b = truth(base);
      let flip: ConditionDistance['flip'] = null;
      // Walk outwards in growing steps, up and down together, then bisect the first change.
      let prev = 0;
      for (const step of SEARCH_STEPS) {
        const hits: number[] = [];
        for (const sign of [1, -1]) {
          if (truth(base * (1 + sign * step)) === b) continue;
          let lo = prev;
          let hi = step;
          for (let k = 0; k < 18; k++) {
            const mid = (lo + hi) / 2;
            if (truth(base * (1 + sign * mid)) === b) lo = mid;
            else hi = mid;
          }
          hits.push(sign * hi);
        }
        if (hits.length) {
          const best = hits.reduce((a, c) => (Math.abs(c) < Math.abs(a) ? c : a));
          flip = { price: base * (1 + best), change: best };
          break;
        }
        prev = step;
      }
      let priceDependent = flip != null;
      if (!priceDependent) {
        const lo = at(base * (1 - SEARCH_RANGE));
        const loL = value(lo, condition.left, t);
        const loR = value(lo, condition.right, t);
        const hi = at(base * (1 + SEARCH_RANGE));
        const differs = (a: number, c: number) => !(Object.is(a, c) || Math.abs(a - c) <= 1e-12 * Math.max(1, Math.abs(a)));
        priceDependent = differs(loL, value(hi, condition.left, t)) || differs(loR, value(hi, condition.right, t));
      }
      work.c[t] = base;
      work.h[t] = h0;
      work.l[t] = l0;
      out.push({
        group,
        index,
        condition,
        now: evalCondition(latest, condition, n - 1),
        left: value(latest, condition.left, n - 1),
        right: value(latest, condition.right, n - 1),
        base: b,
        flip,
        priceDependent,
      });
    });
  return out;
}
