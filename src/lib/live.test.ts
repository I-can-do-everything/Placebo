import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, CADENCE, fetchQuote, nextCheckMs, QuoteError, startPoller } from './live';
import { LoadError, loadLiveHistory, retryAfterSeconds } from './data';
import { actionWords, ago, changeWords, fmtPrice } from '../components/LiveMonitor';
import type { MonitorState } from '../core/monitor';

/** A stand-in for the page's document: visibility and its change event are all the poller reads. */
function fakeDocument(state: 'visible' | 'hidden' = 'visible') {
  const t = new EventTarget() as EventTarget & { visibilityState: string };
  t.visibilityState = state;
  vi.stubGlobal('document', t);
  return {
    show: () => {
      t.visibilityState = 'visible';
      t.dispatchEvent(new Event('visibilitychange'));
    },
    hide: () => {
      t.visibilityState = 'hidden';
      t.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('backoff', () => {
  it('doubles from 30 seconds to a 30-minute ceiling and honours Retry-After', () => {
    expect(backoffMs(1, null, 0.5)).toBe(30_000);
    expect(backoffMs(2, null, 0.5)).toBe(60_000);
    expect(backoffMs(4, null, 0.5)).toBe(240_000);
    expect(backoffMs(20, null, 0.5)).toBe(30 * 60_000);
    expect(backoffMs(1, 600, 0.5)).toBe(600_000);
    // Jitter spreads retries by up to 10% either way, so many tabs do not retry in step.
    expect(backoffMs(1, null, 0)).toBe(27_000);
    expect(backoffMs(1, null, 1)).toBe(33_000);
  });
});

describe('check cadence', () => {
  const now = Date.UTC(2026, 11, 4, 14, 20); // 09:20 in New York
  const start = Date.UTC(2026, 11, 4, 14, 30) / 1000;
  it('checks a few seconds after the open instead of up to 15 minutes later', () => {
    expect(nextCheckMs(false, { start }, CADENCE.open, now)).toBe(10 * 60_000 + 5_000);
    expect(nextCheckMs(false, { start }, CADENCE.open, start * 1000 - 1000)).toBe(6_000);
  });
  it('keeps the closed cadence when the open is far away or already past', () => {
    expect(nextCheckMs(false, { start: start + 86400 * 2 }, CADENCE.open, now)).toBe(CADENCE.closed);
    expect(nextCheckMs(false, { start: start - 86400 }, CADENCE.open, now)).toBe(CADENCE.closed);
    expect(nextCheckMs(false, null, CADENCE.open, now)).toBe(CADENCE.closed);
    expect(nextCheckMs(true, { start }, CADENCE.basket, now)).toBe(CADENCE.basket);
  });
});

describe('poller', () => {
  it('checks on its schedule, backs off after failures and recovers', async () => {
    vi.useFakeTimers();
    fakeDocument();
    const outcomes: (number | Error)[] = [CADENCE.open, new QuoteError('down', true), new QuoteError('down', true), CADENCE.open];
    const tick = vi.fn(async () => {
      const o = outcomes.shift() ?? CADENCE.open;
      if (o instanceof Error) throw o;
      return o;
    });
    const errors: (number | null)[] = [];
    const stop = startPoller({ tick, onError: (_e, w) => errors.push(w), whileHidden: () => null });
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CADENCE.open);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(errors[0]).toBeGreaterThanOrEqual(27_000);
    await vi.advanceTimersByTimeAsync(33_000);
    expect(tick).toHaveBeenCalledTimes(3);
    expect(errors[1]).toBeGreaterThanOrEqual(54_000);
    await vi.advanceTimersByTimeAsync(66_000);
    expect(tick).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(10 * CADENCE.open);
    expect(tick).toHaveBeenCalledTimes(4);
  });

  it('stops for good when retrying cannot help', async () => {
    vi.useFakeTimers();
    fakeDocument();
    const tick = vi.fn(async () => {
      throw new QuoteError('no function here', false);
    });
    const errors: (number | null)[] = [];
    const stop = startPoller({ tick, onError: (_e, w) => errors.push(w), whileHidden: () => null });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([null]);
    stop();
  });

  it('waits while the tab is hidden and checks again when it is shown', async () => {
    vi.useFakeTimers();
    const doc = fakeDocument();
    const tick = vi.fn(async () => CADENCE.open);
    const stop = startPoller({ tick, onError: () => {}, whileHidden: () => null });
    await vi.advanceTimersByTimeAsync(0);
    doc.hide();
    await vi.advanceTimersByTimeAsync(30 * CADENCE.open);
    expect(tick).toHaveBeenCalledTimes(1);
    doc.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it('runs a retry that fell due while the tab was hidden as soon as the tab is shown', async () => {
    vi.useFakeTimers();
    const doc = fakeDocument();
    const outcomes: (number | Error)[] = [new QuoteError('down', true)];
    const tick = vi.fn(async () => {
      const o = outcomes.shift() ?? CADENCE.open;
      if (o instanceof Error) throw o;
      return o;
    });
    const schedule: (number | null)[] = [];
    const stop = startPoller({ tick, onError: () => {}, whileHidden: () => null, onSchedule: (at) => schedule.push(at) });
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    doc.hide();
    await vi.advanceTimersByTimeAsync(45_000); // the retry falls due while hidden and waits
    expect(tick).toHaveBeenCalledTimes(1);
    expect(schedule.at(-1)).toBeNull();
    await vi.advanceTimersByTimeAsync(120_000);
    doc.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(schedule.at(-1)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(CADENCE.open);
    expect(tick).toHaveBeenCalledTimes(3);
    stop();
  });

  it('does not cut a backoff short when the tab is shown before the retry is due', async () => {
    vi.useFakeTimers();
    const doc = fakeDocument();
    const outcomes: (number | Error)[] = [new QuoteError('down', true)];
    const tick = vi.fn(async () => {
      const o = outcomes.shift() ?? CADENCE.open;
      if (o instanceof Error) throw o;
      return o;
    });
    const stop = startPoller({ tick, onError: () => {}, whileHidden: () => null, refreshOnShowAfter: 1000 });
    await vi.advanceTimersByTimeAsync(0);
    doc.hide();
    await vi.advanceTimersByTimeAsync(5_000);
    doc.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
  });

  it('keeps checking slowly in the background while alerts are on', async () => {
    vi.useFakeTimers();
    const doc = fakeDocument();
    const tick = vi.fn(async () => CADENCE.open);
    const stop = startPoller({ tick, onError: () => {}, whileHidden: () => CADENCE.hidden });
    await vi.advanceTimersByTimeAsync(0);
    doc.hide();
    await vi.advanceTimersByTimeAsync(CADENCE.open); // the check already scheduled runs, then slows down
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CADENCE.hidden - 1000);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(3);
    stop();
  });
});

describe('quote errors', () => {
  const answer = (status: number, ct: string, body: string, headers: Record<string, string> = {}) =>
    vi.stubGlobal('fetch', async () => new Response(body, { status, headers: { 'content-type': ct, ...headers } }));
  const failure = async () => {
    try {
      await fetchQuote('SPY', '1d');
    } catch (e) {
      return e as QuoteError;
    }
    throw new Error('expected a failure');
  };

  it('retries platform error pages and honours their Retry-After', async () => {
    for (const [status, ct] of [
      [429, 'text/html; charset=utf-8'],
      [502, 'text/html'],
      [503, 'text/html'],
      [504, 'text/plain; charset=utf-8'],
    ] as const) {
      answer(status, ct, '<html>error</html>', { 'retry-after': '60' });
      const e = await failure();
      expect(e.retry, String(status)).toBe(true);
      expect(e.retryAfter).toBe(60);
      expect(e.message).not.toMatch(/no live price function/);
    }
  });

  it('says there is no live function only for a plain-files fallback or not-found page', async () => {
    for (const status of [200, 404]) {
      answer(status, 'text/html', '<!doctype html><title>Placebo</title>');
      const e = await failure();
      expect(e.retry).toBe(false);
      expect(e.message).toMatch(/no live price function/);
    }
  });

  it('keeps the JSON answers as they were', async () => {
    answer(404, 'application/json', '{"error":"unknown"}');
    expect((await failure()).message).toBe('Yahoo Finance has no live prices for SPY.');
    answer(503, 'application/json', '{"error":"upstream"}', { 'retry-after': '120' });
    const e = await failure();
    expect([e.retry, e.retryAfter]).toEqual([true, 120]);
  });

  it('lets the history loader retry a platform error page too', async () => {
    answer(504, 'text/plain', 'FUNCTION_INVOCATION_TIMEOUT');
    const e = await loadLiveHistory('XYZ', '1d').catch((x) => x as LoadError);
    expect(e).toBeInstanceOf(LoadError);
    expect((e as LoadError).retry).toBe(true);
    answer(200, 'text/html', '<!doctype html>');
    const f = (await loadLiveHistory('XYZ', '1d').catch((x) => x)) as LoadError;
    expect(f.retry).toBe(false);
    expect(f.message).toMatch(/no live data function/);
  });

  it('reads Retry-After in seconds or as a date', () => {
    const r = (v: string) => new Response('', { headers: { 'retry-after': v } });
    expect(retryAfterSeconds(r('90'))).toBe(90);
    expect(retryAfterSeconds(r('0'))).toBeNull();
    expect(retryAfterSeconds(r('Thu, 01 Jan 2026 00:02:00 GMT'), Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(120);
    expect(retryAfterSeconds(r('soon'))).toBeNull();
  });
});

describe('monitor wording', () => {
  const flat: MonitorState = { position: null, lastEvent: null, pending: null, ruined: false };
  const entry: MonitorState = { ...flat, pending: { kind: 'entry', reason: 'signal' } };
  const long: MonitorState = {
    ...flat,
    position: { side: 'long', entryIndex: 1, entryPrice: 10, barsHeld: 3, gain: 0.1, stop: null, target: null, barsLeft: 2 },
    pending: { kind: 'exit', reason: 'time' },
  };

  it('says what the latest close asks for', () => {
    expect(actionWords(flat, 'long')).toBe('Stay out');
    expect(actionWords(entry, 'long')).toBe('Buy at the next open');
    expect(actionWords(entry, 'short')).toBe('Sell short at the next open');
    expect(actionWords(long, 'long')).toBe('Sell at the next open (time limit)');
    expect(actionWords({ ...long, side: 'short', pending: null } as never, 'short')).toBe('Stay in');
  });

  it('marks signals on a bar still trading as provisional', () => {
    expect(changeWords('SPY', entry, 'long', true, 512.3)).toBe('SPY: provisional entry signal. If the bar closed at 512.30, the rules would buy at the next open.');
    expect(changeWords('SPY', entry, 'long', false, 512.3)).toBe('SPY: entry signal at the latest close. Buy at the next open.');
  });

  it('writes prices and ages plainly', () => {
    expect(fmtPrice(43294.061)).toBe('43,294.06');
    expect(fmtPrice(0.012345)).toBe('0.01235');
    expect(ago(20)).toBe('under a minute ago');
    expect(ago(600)).toBe('10 minutes ago');
    expect(ago(7200)).toBe('2 hours ago');
    expect(ago(86400 * 3)).toBe('3 days ago');
  });
});
