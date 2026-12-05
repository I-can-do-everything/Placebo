import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { INDICATOR_MAP, isIndicatorId, wma, sma, ema, rma, stdev, highest, lowest, cci, mfi, roc, vwap } from '../core/indicators';
import { SeriesCache, TEMPLATES, defaultStrategy, type Strategy } from '../core/strategy';
import { planAxis } from '../core/optimize';
import { checkStrategy } from './validate';
import { decodeSessionChecked, encodeSession, hasSession } from './share';
import { parseOhlcvCsv } from './data';
import { longestLookback, spell, strategyWords } from './words';
import { compactUsd, money as moneyFmt, num as numFmt, pct as pctFmt, signedPct as signedPctFmt } from './format';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const base = (): Strategy => defaultStrategy();
const withEntry = (rule: unknown) => ({ ...base(), entry: { logic: 'all', rules: [rule] } });
const ind = (id: string, params: number[], output = 'value') => ({ type: 'indicator', id, params, output });

describe('strategy validation (share links and Open JSON)', () => {
  it('accepts every template unchanged', () => {
    for (const t of TEMPLATES) {
      const c = checkStrategy(structuredClone(t.strategy));
      expect(c.ok).toBe(true);
      if (c.ok) {
        expect(c.adjusted).toEqual([]);
        expect(c.strategy).toEqual(t.strategy);
      }
    }
  });

  it.each([
    ['unknown indicator', withEntry({ left: ind('NOPE', [5]), op: 'gt', right: { type: 'number', value: 1 } })],
    ['inherited key as indicator id', withEntry({ left: ind('constructor', [5]), op: 'gt', right: { type: 'number', value: 1 } })],
    ['__proto__ as indicator id', withEntry({ left: ind('__proto__', []), op: 'gt', right: { type: 'number', value: 1 } })],
    ['null rule', withEntry(null)],
    ['empty rule', withEntry({})],
    ['unknown comparator', withEntry({ left: { type: 'price', field: 'close' }, op: 'toString', right: { type: 'number', value: 1 } })],
    ['wrong number of params', withEntry({ left: ind('SMA', [5, 6]), op: 'gt', right: { type: 'number', value: 1 } })],
    ['string param', withEntry({ left: ind('SMA', ['5'] as unknown as number[]), op: 'gt', right: { type: 'number', value: 1 } })],
    ['output that does not exist', withEntry({ left: ind('SMA', [5], '__proto__'), op: 'gt', right: { type: 'number', value: 1 } })],
    ['non-finite number', withEntry({ left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'number', value: null } })],
    ['unknown price field', withEntry({ left: { type: 'price', field: 'constructor' }, op: 'gt', right: { type: 'number', value: 1 } })],
    ['too many rules', { ...base(), entry: { logic: 'all', rules: Array.from({ length: 21 }, () => base().entry.rules[0]) } }],
    ['bad logic', { ...base(), exit: { logic: 'some', rules: [] } }],
    ['not an object', 'hello'],
    ['missing costs', { ...base(), costs: null }],
  ])('rejects %s', (_, x) => {
    expect(checkStrategy(x).ok).toBe(false);
  });

  it('clamps out-of-range numbers to the limits the UI allows and says so', () => {
    const s = withEntry({ left: ind('WMA', [-1e12]), op: 'gt', right: { type: 'number', value: 1 } }) as any;
    s.costs = { commissionBps: -50, slippageBps: -50 };
    s.sizePct = 500;
    s.risk = { stopLossPct: -3, takeProfitPct: null, trailingStopPct: null, maxBars: 2.6 };
    s.name = 'x'.repeat(1000);
    const c = checkStrategy(s);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect((c.strategy.entry.rules[0].left as any).params).toEqual([INDICATOR_MAP.WMA.params[0].min]);
    expect(c.strategy.costs).toEqual({ commissionBps: 0, slippageBps: 0 });
    expect(c.strategy.sizePct).toBe(100);
    expect(c.strategy.risk.stopLossPct).toBe(0.1);
    expect(c.strategy.risk.maxBars).toBe(3);
    expect(c.strategy.name.length).toBe(200);
    expect(c.adjusted.length).toBeGreaterThan(3);
  });

  it('drops unknown extra keys so nothing unexpected reaches the engine', () => {
    const s = { ...base(), extra: 1, entry: { ...base().entry, junk: true } } as any;
    const c = checkStrategy(s);
    expect(c.ok && Object.keys(c.strategy).sort()).toEqual(['costs', 'entry', 'exit', 'name', 'risk', 'side', 'sizePct']);
  });
});

describe('share links', () => {
  it('round-trips a session', () => {
    const s = { symbol: 'QQQ', strategy: TEMPLATES[1].strategy, startYear: 2010, endYear: 2020, interval: '1d' as const };
    const { session, issue } = decodeSessionChecked('#' + encodeSession(s));
    expect(issue).toBeNull();
    expect(session).toEqual(s);
    expect(encodeSession(s)).not.toMatch(/[&]i=/);
  });

  it('carries the bar size, and reads links without one as daily', () => {
    for (const interval of ['1h', '1wk', '1mo'] as const) {
      const s = { symbol: 'BTC-USD', strategy: TEMPLATES[0].strategy, startYear: null, endYear: null, interval };
      expect(decodeSessionChecked('#' + encodeSession(s)).session).toEqual(s);
    }
    expect(decodeSessionChecked(`#s=SPY&q=${b64(base())}`).session.interval).toBe('1d');
    const odd = decodeSessionChecked(`#s=SPY&i=3m&q=${b64(base())}`);
    expect(odd.session.interval).toBe('1d');
    expect(odd.issue?.tone).toBe('warn');
  });

  it('falls back to the default strategy with a notice when the link is invalid', () => {
    const { session, issue } = decodeSessionChecked(`#s=SPY&q=${b64(withEntry({ left: ind('NOPE', [5]), op: 'gt', right: { type: 'number', value: 1 } }))}`);
    expect(session.strategy).toEqual(defaultStrategy());
    expect(issue?.tone).toBe('bad');
    expect(decodeSessionChecked('#s=SPY&q=%%%').issue?.tone).toBe('bad');
  });

  it('warns when values were clamped', () => {
    const s = { ...base(), costs: { commissionBps: -50, slippageBps: -50 } };
    const { session, issue } = decodeSessionChecked(`#s=SPY&q=${b64(s)}`);
    expect(session.strategy.costs).toEqual({ commissionBps: 0, slippageBps: 0 });
    expect(issue?.tone).toBe('warn');
  });

  it('puts reversed years in order and ignores absurd ones', () => {
    expect(decodeSessionChecked('#s=SPY&from=2030&to=1990').session).toMatchObject({ startYear: 1990, endYear: 2030 });
    expect(decodeSessionChecked('#s=SPY&from=-5&to=1e9').session).toMatchObject({ startYear: null, endYear: null });
  });

  it('keeps uploaded-file symbols distinct from tickers', () => {
    expect(decodeSessionChecked('#s=%40MINE&q=' + b64(base())).session.symbol).toBe('@MINE');
    expect(decodeSessionChecked('#s=%40%40&q=' + b64(base())).session.symbol).toBe('SPY');
  });

  it('only treats links with a strategy as sessions', () => {
    expect(hasSession('?s=20')).toBe(false);
    expect(hasSession('#s=SPY&from=&to=&q=abc')).toBe(true);
  });
});

describe('landing forwarder (public/forward.js)', () => {
  const run = (search: string, hash: string) => {
    let replaced: string | null = null;
    const ctx = {
      window: { location: { search, hash, replace: (u: string) => (replaced = u) } },
      document: { documentElement: { style: {} as Record<string, string> } },
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      escape,
    };
    runInNewContext(readFileSync('public/forward.js', 'utf8'), ctx);
    return replaced;
  };
  const q = Buffer.from(JSON.stringify(base())).toString('base64url');
  it('forwards real shared sessions with the hash and query intact', () => {
    expect(run('', `#s=SPY&from=&to=&q=${q}`)).toBe(`/app/#s=SPY&from=&to=&q=${q}`);
    expect(run(`?s=SPY&q=${q}`, '')).toBe(`/app/?s=SPY&q=${q}`);
    expect(run('?s=20', `#s=SPY&q=${q}`)).toBe(`/app/?s=20#s=SPY&q=${q}`);
  });
  it('ignores tracking parameters such as X/Twitter ?s=20 and search ?q=', () => {
    expect(run('?s=20', '')).toBeNull();
    expect(run('?t=abc&s=46', '')).toBeNull();
    expect(run('?q=backtester', '')).toBeNull();
    expect(run('', '#how')).toBeNull();
  });
});

describe('indicator guards', () => {
  const x = Array.from({ length: 50 }, (_, i) => 100 + i);
  it.each([-1e12, -1, 0, 0.5, NaN, Infinity, 1e12])('period %s never grows the output or hangs', (p) => {
    for (const f of [sma, ema, rma, wma, stdev, (a: number[], n: number) => highest(a, n), (a: number[], n: number) => lowest(a, n, true), roc]) {
      const out = f(x, p);
      expect(out.length).toBe(x.length);
      expect(Object.keys(out).length).toBe(x.length);
    }
    const b = { o: x, h: x, l: x, c: x, v: x };
    for (const f of [cci, mfi, vwap]) expect(f(b, p).length).toBe(x.length);
  });
  it('does not resolve inherited names as indicators', () => {
    expect(isIndicatorId('constructor')).toBe(false);
    expect(isIndicatorId('toString')).toBe(false);
    expect(INDICATOR_MAP['constructor']).toBeUndefined();
    expect(isIndicatorId('SMA')).toBe(true);
    const cache = new SeriesCache({ o: x, h: x, l: x, c: x, v: x });
    expect(() => cache.get({ type: 'indicator', id: 'constructor', params: [], output: 'value' })).toThrow(/Unknown indicator/);
  });
});

describe('optimizer axis plan', () => {
  it('widens the step to cover a long range instead of truncating it', () => {
    const p = planAxis(5, 200, 1, 25, 1);
    expect(p.problem).toBeNull();
    expect(p.widenedStep).toBe(9);
    expect(p.values.length).toBeLessThanOrEqual(25);
    expect(p.values[0]).toBe(5);
    expect(p.values[p.values.length - 1]).toBeGreaterThan(190);
  });
  it('reports reversed, zero-step and empty ranges', () => {
    expect(planAxis(20, 10, 1).problem).toMatch(/smaller/);
    expect(planAxis(10, 20, 0).problem).toMatch(/above zero/);
    expect(planAxis(10, 20, -1).problem).toMatch(/above zero/);
    expect(planAxis(NaN, 20, 1).problem).toMatch(/Fill in/);
  });
  it('leaves small grids alone', () => {
    expect(planAxis(10, 30, 10)).toEqual({ values: [10, 20, 30], problem: null, widenedStep: null });
  });
});

describe('CSV upload parsing', () => {
  const rows = (n: number, date: (i: number) => string, sep = ',', fmt = (v: number) => String(v)) =>
    [['Date', 'Open', 'High', 'Low', 'Close', 'Volume'].join(sep), ...Array.from({ length: n }, (_, i) => [date(i), fmt(10 + i / 2), fmt(11 + i / 2), fmt(9 + i / 2), fmt(10.5 + i / 2), '1000'].join(sep))].join('\n');
  const iso = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);

  it('reads a normal file and labels it as an upload', () => {
    const b = parseOhlcvCsv(rows(40, iso), 'MINE', 'mine.csv');
    expect(b.d.length).toBe(40);
    expect(b.uploaded).toEqual({ fileName: 'mine.csv' });
    expect(b.symbol).toBe('MINE');
  });

  it('skips rows with absurd dates and rejects implausible spans instead of hanging', () => {
    const text = rows(30, (i) => (i === 29 ? '+275760-09-13' : iso(i)));
    expect(() => parseOhlcvCsv(text, 'WIDE')).toThrow(/Not enough valid rows/);
    const long = rows(35, (i) => (i === 34 ? '9999-12-31' : iso(i)));
    const b = parseOhlcvCsv(long, 'Y9999');
    expect(new Date(b.d[b.d.length - 1] * 864e5).getUTCFullYear()).toBeLessThan(2100);
    const ancient = rows(45, (i) => (i < 5 ? `1066-01-0${i + 1}` : iso(i)));
    expect(parseOhlcvCsv(ancient, 'OLD').d.length).toBe(40);
  });

  it('reads European exports: semicolons, dd.mm.yyyy dates and decimal commas', () => {
    const eu = (i: number) => {
      const d = new Date(Date.UTC(2024, 0, 1 + i));
      return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
    };
    const b = parseOhlcvCsv(rows(40, eu, ';', (v) => v.toFixed(2).replace('.', ',')), 'EURO');
    expect(b.d.length).toBe(40);
    expect(b.c[0]).toBeCloseTo(10.5);
    expect(b.d[0]).toBe(Date.UTC(2024, 0, 1) / 864e5);
    const thousands = parseOhlcvCsv(rows(40, eu, ';', (v) => (v * 1000).toLocaleString('de-DE', { minimumFractionDigits: 2 })), 'K');
    expect(thousands.c[0]).toBeCloseTo(10500);
    const dotDecimals = parseOhlcvCsv(rows(40, iso, ';'), 'DOTS');
    expect(dotDecimals.c[1]).toBeCloseTo(11);
  });
});

describe('plain words', () => {
  it('spells out indicators, direction and costs as percentages', () => {
    const w = strategyWords(defaultStrategy(), 'SPY');
    expect(w).toContain('Buy SPY');
    expect(w).toContain('the 50-day average price crosses above the 200-day average price');
    expect(w).toContain('0.01% fee');
    expect(w).toContain('0.02% slippage');
    expect(w).not.toMatch(/bps|SMA\(/);
    expect(strategyWords({ ...defaultStrategy(), side: 'short' }, 'QQQ')).toContain('Sell QQQ short');
  });
  it('names periods by the bar size', () => {
    const w = strategyWords(defaultStrategy(), 'SPY', '1wk');
    expect(w).toContain('50-week average price');
    expect(w).toContain("next week's open");
    expect(w).not.toMatch(/-day/);
    const h = strategyWords({ ...defaultStrategy(), risk: { ...defaultStrategy().risk, maxBars: 8 } }, 'BTC-USD', '1h');
    expect(h).toContain('200-hour average price');
    expect(h).toContain('a limit of 8 hours per trade');
    expect(strategyWords(defaultStrategy(), 'SPY')).toContain('50-day average price');
    expect(longestLookback(defaultStrategy(), '1mo')?.words).toBe('the 200-month average price');
  });

  it('finds the longest warm-up', () => {
    expect(longestLookback(defaultStrategy())?.bars).toBe(200);
    expect(longestLookback(TEMPLATES.find((t) => t.key === 'macd-trend')!.strategy)?.bars).toBe(200);
  });
});

describe('number formatting for the screen', () => {
  it('writes negatives with a true minus sign and zero without a sign', () => {
    expect(pctFmt(-0.159)).toBe('−15.9%');
    expect(signedPctFmt(-0.552)).toBe('−55.2%');
    expect(signedPctFmt(1.024)).toBe('+102.4%');
    expect(pctFmt(-0.00001)).toBe('0.0%');
    expect(numFmt(-1.5)).toBe('−1.50');
    expect(moneyFmt(-1234)).toBe('−$1,234');
  });
  it('drops trailing zeros on compact axis prices', () => {
    expect(compactUsd(120000)).toBe('$120k');
    expect(compactUsd(12000)).toBe('$12k');
    expect(compactUsd(5200)).toBe('$5.2k');
    expect(compactUsd(20235)).toBe('$20.2k');
    expect(compactUsd(1250000)).toBe('$1.25M');
    expect(compactUsd(2000000)).toBe('$2M');
    expect(compactUsd(850)).toBe('$850');
  });
  it('spells counts below a hundred for the start of a sentence', () => {
    expect(spell(13)).toBe('Thirteen');
    expect(spell(42)).toBe('Forty-two');
    expect(spell(40)).toBe('Forty');
    expect(spell(500)).toBe('500');
  });
});
