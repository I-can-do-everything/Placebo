import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffMs, CADENCE, QuoteError, startPoller } from './live';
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
