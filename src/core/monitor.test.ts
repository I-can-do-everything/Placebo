import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runBacktest, type Bars } from './engine';
import { conditionDistances, lastBarFinal, marketOpen, monitorState, spliceRecent, stateKey, type SessionInfo } from './monitor';
import { evalCondition, SeriesCache, TEMPLATES, type Strategy } from './strategy';

const load = (s: string): Bars => JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'public', 'data', `${s}.json`), 'utf8'));
const head = (b: Bars, n: number): Bars => ({ ...b, d: b.d.slice(0, n), o: b.o.slice(0, n), h: b.h.slice(0, n), l: b.l.slice(0, n), c: b.c.slice(0, n), v: b.v.slice(0, n) });

describe('monitor state agrees with the engine one bar later', () => {
  // The monitor's verdict at the close of bar t must be exactly what the engine does at bar t+1.
  const withRisk: Strategy[] = TEMPLATES.map((t) => t.strategy);
  withRisk.push({ ...TEMPLATES[0].strategy, side: 'short', risk: { stopLossPct: 6, takeProfitPct: 9, trailingStopPct: null, maxBars: 25 } });
  for (const sym of ['SPY', 'NVDA', 'BTC-USD']) {
    it(`${sym}: position, pending order and last event`, () => {
      const all = load(sym);
      let checked = 0;
      let signals = 0;
      for (const strategy of withRisk) {
        for (let t = 400; t < all.c.length - 1; t += 37) {
          const now = monitorState(head(all, t + 1), strategy);
          const next = runBacktest(head(all, t + 2), strategy);
          const enteredNext = next.trades.find((tr) => tr.entryIndex === t + 1);
          const openAtT = next.trades.find((tr) => tr.entryIndex <= t && tr.exitIndex > t);
          // Position held over the close of t (a trade still open after bar t).
          expect(!!now.position, `${strategy.name} t=${t}`).toBe(!!openAtT);
          if (now.position && openAtT) expect(now.position.entryIndex).toBe(openAtT.entryIndex);
          if (now.pending?.kind === 'entry') {
            signals++;
            expect(enteredNext, `${strategy.name} entry t=${t}`).toBeTruthy();
          } else expect(enteredNext && !now.position).toBeFalsy();
          if (now.position) {
            const exitedAtOpen = openAtT!.exitIndex === t + 1 && (openAtT!.reason === 'signal' || openAtT!.reason === 'time');
            expect(exitedAtOpen, `${strategy.name} exit t=${t}`).toBe(now.pending?.kind === 'exit');
            if (now.pending) signals++;
          }
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(100);
      expect(signals).toBeGreaterThan(0);
    });
  }

  it('reports the latest fill, with stops dated to the bar they hit', () => {
    const all = load('SPY');
    const s: Strategy = { ...TEMPLATES[3].strategy }; // Bollinger dip with an 8% stop
    const st = monitorState(all, s);
    const r = runBacktest(all, s);
    const closed = r.trades.filter((t) => t.reason !== 'end');
    const last = closed.at(-1)!;
    const lastOpen = r.trades.at(-1)!;
    if (lastOpen.reason === 'end') {
      expect(st.lastEvent).toMatchObject({ kind: 'entry', fillIndex: lastOpen.entryIndex, signalIndex: lastOpen.entryIndex - 1 });
    } else {
      expect(st.lastEvent).toMatchObject({ kind: 'exit', fillIndex: last.exitIndex });
      if (last.reason === 'stop') expect(st.lastEvent!.signalIndex).toBe(last.exitIndex);
    }
    expect(stateKey(st)).toMatch(/^(flat|long)\|/);
  });

  it('gives the stop, target and time limit of an open position', () => {
    const b: Bars = { d: [0, 1, 2, 3, 4], o: [10, 10, 10, 11, 12], h: [10, 10, 10.5, 12, 13], l: [10, 10, 9.6, 10.5, 11.5], c: [10, 10, 10, 11.5, 12.5], v: [1, 1, 1, 1, 1] };
    const s: Strategy = {
      ...TEMPLATES[0].strategy,
      entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'number', value: 9 } }] },
      exit: { logic: 'all', rules: [] },
      risk: { stopLossPct: 5, takeProfitPct: 50, trailingStopPct: 10, maxBars: 10 },
      costs: { commissionBps: 0, slippageBps: 0 },
    };
    const st = monitorState(b, s);
    expect(st.position).toMatchObject({ entryIndex: 1, entryPrice: 10, barsHeld: 4, target: 15, barsLeft: 6 });
    // The trailing stop (10% under the 13 high) is tighter than the 5% stop at 9.5.
    expect(st.position!.stop!.kind).toBe('trailing');
    expect(st.position!.stop!.price).toBeCloseTo(11.7, 10);
    expect(st.position!.gain).toBeCloseTo(0.25, 10);
  });
});

describe('bringing a history up to date', () => {
  const hist: Bars = { d: [10, 11, 12, 13], o: [1, 2, 3, 4], h: [1, 2, 3, 4], l: [1, 2, 3, 4], c: [1, 2, 3, 4], v: [1, 1, 1, 1] };
  it('replaces the shared tail and rescales the older history to the recent bars', () => {
    const recent: Bars = { d: [12, 13, 14], o: [6, 8, 10], h: [6, 8, 10], l: [6, 8, 10], c: [6, 8, 10], v: [5, 5, 5] };
    const out = spliceRecent(hist, recent)!;
    expect(out.d).toEqual([10, 11, 12, 13, 14]);
    expect(out.c).toEqual([2, 4, 6, 8, 10]);
    expect(out.v).toEqual([1, 1, 5, 5, 5]);
    // The input is not changed.
    expect(hist.c).toEqual([1, 2, 3, 4]);
  });
  it('keeps the latest price on the quote basis after a split newer than the history', () => {
    // A ten-for-one split between the snapshot and the recent window: the recent bars and the live
    // quote are a tenth of the snapshot's prices. A 10% stop set on the old basis must sit 10% below
    // the entry on the new one, not at a price that is several times the latest quote.
    const days = 300;
    const snap: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
    for (let i = 0; i < days; i++) {
      const p = 700 + 30 * Math.sin(i / 15) + i * 0.2;
      snap.d.push(20000 + i), snap.o.push(p), snap.h.push(p * 1.005), snap.l.push(p * 0.995), snap.c.push(p), snap.v.push(1e6);
    }
    const recent: Bars = { d: [], o: [], h: [], l: [], c: [], v: [] };
    for (let i = days - 20; i < days + 5; i++) {
      const p = (i < days ? snap.c[i] : snap.c[days - 1] * (1 + 0.01 * (i - days + 1))) / 10;
      recent.d.push(20000 + i), recent.o.push(p), recent.h.push(p * 1.005), recent.l.push(p * 0.995), recent.c.push(p), recent.v.push(1e7);
    }
    const out = spliceRecent(snap, recent)!;
    const quote = recent.c[recent.c.length - 1];
    expect(out.c[out.c.length - 1]).toBe(quote);
    expect(out.c[0]).toBeCloseTo(snap.c[0] / 10, 9);
    const strategy: Strategy = { ...TEMPLATES[0].strategy, risk: { stopLossPct: 10, takeProfitPct: null, trailingStopPct: null, maxBars: null } };
    const st = monitorState(out, strategy);
    expect(st.position?.stop, 'the test series should end in a position with a stop').toBeTruthy();
    const dist = st.position!.stop!.price / quote - 1;
    expect(dist).toBeLessThan(0);
    expect(dist).toBeGreaterThan(-0.2);
    // Every close stays within a sane range of the quote, so no distance can be quoted across bases.
    for (const c of out.c) expect(c / quote).toBeGreaterThan(0.5), expect(c / quote).toBeLessThan(2);
  });
  it('returns null when the two do not meet', () => {
    expect(spliceRecent(hist, { d: [20, 21], o: [1, 1], h: [1, 1], l: [1, 1], c: [1, 1], v: [1, 1] })).toBeNull();
  });
  it('matches intraday times to the minute', () => {
    const h: Bars = { ...hist, d: [10 + 9.5 / 24, 10 + 10.5 / 24] , o: [1, 2], h: [1, 2], l: [1, 2], c: [1, 2], v: [1, 1] };
    const r: Bars = { d: [10 + 10.5 / 24 + 1e-9, 10 + 11.5 / 24], o: [2, 3], h: [2, 3], l: [2, 3], c: [2, 3], v: [1, 1] };
    expect(spliceRecent(h, r)!.c).toEqual([1, 2, 3]);
  });
});

describe('market hours', () => {
  // Friday 2026-12-04 in New York (UTC-5): 09:30 to 16:00.
  const start = Date.UTC(2026, 11, 4, 14, 30) / 1000;
  const end = Date.UTC(2026, 11, 4, 21, 0) / 1000;
  const day = Math.floor((start - 18000) / 86400);
  const at = (now: number, alwaysOpen = false): SessionInfo => ({ now, session: { start, end }, utcOffset: -18000, alwaysOpen });

  it('knows when the session trades', () => {
    expect(marketOpen(at(start + 60))).toBe(true);
    expect(marketOpen(at(end + 60))).toBe(false);
    expect(marketOpen(at(start - 60))).toBe(false);
    expect(marketOpen(at(end + 99999, true))).toBe(true);
  });

  it('keeps the day, week and month bars open until they are finished', () => {
    expect(lastBarFinal('1d', day, at(start + 600))).toBe(false);
    expect(lastBarFinal('1d', day, at(end + 60))).toBe(true);
    expect(lastBarFinal('1d', day - 1, at(start - 600))).toBe(true);
    // Friday after the close finishes the week, but December still has trading days left.
    expect(lastBarFinal('1wk', day, at(end + 60))).toBe(true);
    expect(lastBarFinal('1wk', day, at(start + 60))).toBe(false);
    expect(lastBarFinal('1mo', day, at(end + 60))).toBe(false);
    // An hourly bar that started at 15:30 ends with the session at 16:00.
    expect(lastBarFinal('1h', day + 15.5 / 24, at(end - 60))).toBe(false);
    expect(lastBarFinal('1h', day + 15.5 / 24, at(end + 1))).toBe(true);
    expect(lastBarFinal('1h', day + 13.5 / 24, at(start + 5 * 3600 + 60))).toBe(true);
    // Crypto: today's bar is forming until midnight UTC.
    const utc = (now: number): SessionInfo => ({ now, session: null, utcOffset: 0, alwaysOpen: true });
    const cday = Math.floor(start / 86400);
    expect(lastBarFinal('1d', cday, utc(start))).toBe(false);
    expect(lastBarFinal('1d', cday, utc((cday + 1) * 86400 + 5))).toBe(true);
  });
});

describe('how close each condition is', () => {
  const closes = [10, 11, 12, 11, 10, 9, 10, 11, 12, 13, 12, 11];
  const b: Bars = { d: closes.map((_, i) => i), o: closes, h: closes, l: closes, c: closes, v: closes.map(() => 100) };
  const s: Strategy = {
    ...TEMPLATES[0].strategy,
    entry: { logic: 'all', rules: [{ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'indicator', id: 'SMA', params: [5], output: 'value' } }] },
    exit: { logic: 'any', rules: [{ left: { type: 'price', field: 'volume' }, op: 'gt', right: { type: 'number', value: 50 } }] },
  };

  it('finds the close that flips a rule on the next bar exactly', () => {
    const [entry, exit] = conditionDistances(b, s, false);
    // Next close x is above SMA(5) when x > (sum of the last four closes + x) / 5, so x > their mean.
    const mean4 = (13 + 12 + 11 + 12) / 4;
    expect(entry.base).toBe(false);
    expect(entry.flip!.price).toBeCloseTo(mean4, 4);
    expect(entry.flip!.change).toBeCloseTo(mean4 / 11 - 1, 4);
    expect(exit.priceDependent).toBe(false);
    expect(exit.flip).toBeNull();
  });

  it('moves the forming bar itself while it trades', () => {
    const [entry] = conditionDistances(b, s, true);
    // With the last bar forming, x replaces 11: x > (12 + 13 + 12 + 11 + x) / 5 is x > 12.
    expect(entry.now).toBe(false);
    expect(entry.flip!.price).toBeCloseTo(12, 4);
  });

  it('flips real rules on real data at the price it reports', () => {
    const spy = load('SPY');
    for (const tpl of TEMPLATES) {
      for (const d of conditionDistances(spy, tpl.strategy, false)) {
        if (!d.flip) continue;
        const n = spy.c.length;
        const test = (x: number) => {
          const c = spy.c[n - 1];
          const bb: Bars = { ...spy, d: [...spy.d, spy.d[n - 1] + 1], o: [...spy.o, c], h: [...spy.h, Math.max(c, x)], l: [...spy.l, Math.min(c, x)], c: [...spy.c, x], v: [...spy.v, spy.v[n - 1]] };
          return evalCondition(new SeriesCache(bb), d.condition, n);
        };
        const beyond = d.flip.price * (1 + Math.sign(d.flip.change) * 1e-4);
        expect(test(beyond), `${tpl.key} ${d.group} ${d.index}`).toBe(!d.base);
      }
    }
  });
});
