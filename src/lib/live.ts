/**
 * Live prices for the signal monitor: one request to /api/quote per check, joined onto the
 * history the backtest already uses, plus the scheduling rules that keep the requests few.
 *
 *  - While the market trades and the tab is in view: one check a minute for the open ticker, one
 *    every five minutes for a basket.
 *  - While the market is shut: one check every fifteen minutes, and one a few seconds after it opens.
 *  - While the tab is hidden: no checks, unless alerts are on, then one every five minutes.
 *  - After a failure: wait 30 seconds, doubling up to 30 minutes, or as long as the server asks.
 */
import type { Quote } from '../../server/quote';
import { lastBarFinal, marketOpen, spliceRecent, type SessionInfo } from '../core/monitor';
import { resample, type Interval } from '../core/timeframe';
import { isJson, LOAD_TIMEOUT_MS, loadBars, loadIndex, loadLiveHistory, noFunctionAnswer, retryAfterSeconds, type SymbolBars } from './data';

export type { Quote };

/** A failed check, with a sentence fit for the page and whether trying again can help. */
export class QuoteError extends Error {
  constructor(
    message: string,
    public retry: boolean,
    /** Seconds the server asked us to wait (Retry-After), if it said. */
    public retryAfter: number | null = null,
  ) {
    super(message);
  }
}

export const CADENCE = {
  /** The open ticker while its market trades. */
  open: 60_000,
  /** A basket while its markets trade. */
  basket: 5 * 60_000,
  /** Anything while its market is shut. */
  closed: 15 * 60_000,
  /** The least time between checks while the tab is hidden and alerts are on. */
  hidden: 5 * 60_000,
} as const;

/** How long after the open to check, so the server's first answer of the session is already in. */
const OPEN_MARGIN_MS = 5_000;

/**
 * Wait before the next check: `whileOpen` while the market trades; while it is shut, the closed
 * cadence, cut short so the first check lands a few seconds after the next session opens.
 */
export function nextCheckMs(open: boolean, session: { start: number } | null, whileOpen: number, now = Date.now()): number {
  if (open) return whileOpen;
  const toOpen = session ? session.start * 1000 - now : -1;
  return toOpen > 0 ? Math.max(5_000, Math.min(CADENCE.closed, toOpen + OPEN_MARGIN_MS)) : CADENCE.closed;
}

/** Wait after the n-th failure in a row: 30 s, 1 min, 2 min … up to 30 min, or Retry-After if longer. */
export function backoffMs(failures: number, retryAfter: number | null = null, jitter = Math.random()): number {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, failures - 1));
  const spread = base * (0.9 + 0.2 * jitter);
  return Math.max(spread, (retryAfter ?? 0) * 1000);
}

/** The bar size the quote endpoint is asked for: hours for hourly rules, days for everything else. */
export const quoteInterval = (interval: Interval): '1d' | '1h' => (interval === '1h' ? '1h' : '1d');

export async function fetchQuote(symbol: string, interval: '1d' | '1h', signal?: AbortSignal): Promise<Quote> {
  const timeout = AbortSignal.timeout(LOAD_TIMEOUT_MS);
  let r: Response;
  try {
    r = await fetch(`/api/quote?symbol=${encodeURIComponent(symbol)}${interval === '1h' ? '&interval=1h' : ''}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'AbortError' && !timeout.aborted) throw e;
    if (name === 'TimeoutError' || name === 'AbortError') throw new QuoteError(`The price service did not answer within ${LOAD_TIMEOUT_MS / 1000} seconds.`, true);
    throw new QuoteError(navigator.onLine === false ? 'You seem to be offline.' : 'The price service could not be reached.', true);
  }
  const after = retryAfterSeconds(r);
  if (noFunctionAnswer(r))
    throw new QuoteError('This copy of Placebo has no live price function (it is served as plain files), so there are no live prices here.', false);
  // A platform error page (rate limit, timeout, gateway error) sits in front of a working function.
  if (!isJson(r))
    throw new QuoteError(
      r.status === 429 ? 'The price service is getting too many requests just now.' : `The price service had a problem answering just now (error ${r.status}).`,
      true,
      after,
    );
  const body = await r.json().catch(() => ({}));
  if (r.status === 404 || r.status === 400) throw new QuoteError(`Yahoo Finance has no live prices for ${symbol}.`, false);
  if (!r.ok) throw new QuoteError(`Yahoo Finance did not return a price for ${symbol} just now.`, true, after);
  if (!body?.recent?.d?.length || !Number.isFinite(body.price)) throw new QuoteError(`The price service sent an answer for ${symbol} that could not be read.`, true);
  return body as Quote;
}

export const sessionInfo = (q: Quote, now = Date.now() / 1000): SessionInfo => ({ now, session: q.session, utcOffset: q.utcOffset, alwaysOpen: q.instrumentType === 'CRYPTOCURRENCY' });

export interface LiveSeries {
  bars: SymbolBars;
  /** The latest bar is still trading, so a signal on it is provisional. */
  forming: boolean;
  open: boolean;
  /** Where the bars before the recent window came from. */
  history: 'snapshot' | 'live';
}

/**
 * The history at the rules' bar size with the latest prices joined on. Daily history comes from the
 * bundled snapshot when there is one, otherwise from /api/bars; if the snapshot is older than the
 * recent window, the full live history is fetched instead. Weekly and monthly bars are rebuilt from
 * the joined days.
 */
export async function liveSeries(symbol: string, interval: Interval, q: Quote, now = Date.now() / 1000): Promise<LiveSeries> {
  const base = quoteInterval(interval);
  let hist = await loadBars(symbol, base);
  const idx = base === '1d' ? await loadIndex().catch(() => null) : null;
  let history: LiveSeries['history'] = idx?.assets.some((a) => a.s === symbol.toUpperCase()) ? 'snapshot' : 'live';
  let joined = spliceRecent(hist, q.recent);
  if (!joined) {
    hist = await loadLiveHistory(symbol, base);
    history = 'live';
    joined = spliceRecent(hist, q.recent);
  }
  if (!joined) throw new QuoteError(`The latest prices for ${symbol} could not be joined to its history. Reload the page to fetch both again.`, false);
  const s = sessionInfo(q, now);
  const lastDay = joined.d[joined.d.length - 1];
  const bars = interval === '1wk' || interval === '1mo' ? { ...resample(joined, interval), interval } : joined;
  return { bars, forming: !lastBarFinal(interval, lastDay, s), open: marketOpen(s), history };
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

export interface PollerOptions {
  /** One check. Resolves with the milliseconds until the next one. */
  tick: (signal: AbortSignal) => Promise<number>;
  /** Called after a failed check with the wait before the next try (null when it will not retry). */
  onError: (e: unknown, retryInMs: number | null) => void;
  /** The least wait between checks while the tab is hidden, or null to stop until it is shown again. */
  whileHidden: () => number | null;
  /** When the next check is due (ms since 1970), or null when none is scheduled. */
  onSchedule?: (at: number | null) => void;
  /** Minimum age of the last check before showing the tab again triggers a new one. */
  refreshOnShowAfter?: number;
}

/** Runs `tick` now and then on its own schedule until the returned function is called. */
export function startPoller(o: PollerOptions): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ctrl: AbortController | null = null;
  let waiting = false;
  let busy = false;
  let fails = 0;
  let lastRun = 0;
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const due = (ms: number) => {
    if (stopped) return;
    clearTimeout(timer);
    o.onSchedule?.(Date.now() + ms);
    timer = setTimeout(run, ms);
  };
  const run = async () => {
    if (stopped || busy) return;
    if (hidden() && o.whileHidden() == null) {
      waiting = true;
      o.onSchedule?.(null);
      return;
    }
    busy = true;
    lastRun = Date.now();
    ctrl = new AbortController();
    try {
      let next = await o.tick(ctrl.signal);
      fails = 0;
      const h = hidden() ? o.whileHidden() : null;
      if (h != null) next = Math.max(next, h);
      busy = false;
      due(next);
    } catch (e) {
      busy = false;
      if (stopped || (e as Error)?.name === 'AbortError') return;
      fails++;
      const retry = !(e instanceof QuoteError) || e.retry;
      const wait = retry ? backoffMs(fails, e instanceof QuoteError ? e.retryAfter : null) : null;
      o.onError(e, wait);
      if (wait == null) o.onSchedule?.(null);
      else due(wait);
    }
  };
  const onVisibility = () => {
    if (hidden()) return;
    // A check (or a retry) that fell due while the tab was hidden runs now, whatever failed before.
    if (waiting) {
      waiting = false;
      clearTimeout(timer);
      void run();
      return;
    }
    // Otherwise refresh a stale page, unless a retry after a failure is already on its way.
    if (fails === 0 && Date.now() - lastRun > (o.refreshOnShowAfter ?? CADENCE.open)) {
      clearTimeout(timer);
      void run();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    ctrl?.abort();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

// ---------------------------------------------------------------------------
// Browser notifications
// ---------------------------------------------------------------------------

export type NotifyPermission = 'unsupported' | 'default' | 'granted' | 'denied';

export const notifyPermission = (): NotifyPermission => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

/** Asks for permission. Call only from a click: browsers ignore or block requests made without one. */
export async function requestNotifyPermission(): Promise<NotifyPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Shows a notification, replacing an earlier one with the same tag. Returns false where the page
 * cannot construct one (some mobile browsers allow notifications only from a service worker).
 */
export function notify(title: string, body: string, tag: string): boolean {
  if (notifyPermission() !== 'granted') return false;
  try {
    const n = new Notification(title, { body, tag, icon: '/favicon.svg' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
