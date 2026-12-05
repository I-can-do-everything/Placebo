import { describe, expect, it } from 'vitest';
import { parseDateCell, parseOhlcvCsv, splitLine } from './csv';
import { barTime } from '../core/timeframe';

/** 40 bars of a gentle random walk, as [minutes since 1970, open, high, low, close, volume]. */
function series(stepMinutes: number, startIso = '2024-01-02T00:00:00Z', n = 40) {
  const t0 = Date.parse(startIso) / 60000;
  const out: number[][] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = +(px * (1 + 0.01 * Math.sin(i))).toFixed(4);
    out.push([t0 + i * stepMinutes, o, Math.max(o, c) + 1, Math.min(o, c) - 1, c, 1000 + i]);
    px = c;
  }
  return out;
}
const pad = (x: number) => String(x).padStart(2, '0');
const parts = (min: number) => {
  const d = new Date(min * 60000);
  return { y: d.getUTCFullYear(), m: pad(d.getUTCMonth() + 1), d: pad(d.getUTCDate()), H: pad(d.getUTCHours()), M: pad(d.getUTCMinutes()) };
};

describe('CSV dialects', () => {
  it('reads a Yahoo Finance download and rescales by the adjusted close', () => {
    const rows = series(1440).map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d},${o},${h},${l},${c},${c / 2},${v}`;
    });
    const b = parseOhlcvCsv(['Date,Open,High,Low,Close,Adj Close,Volume', ...rows].join('\n'), 'Y');
    expect(b.dialect).toBe('yahoo');
    expect(b.interval).toBe('1d');
    expect(b.c[0]).toBeCloseTo(series(1440)[0][4] / 2, 10);
    expect(b.o[0]).toBeCloseTo(series(1440)[0][1] / 2, 10);
  });

  it('reads a TradingView export with Unix seconds and extra indicator columns', () => {
    const rows = series(60, '2024-01-02T14:30:00Z').map(([t, o, h, l, c, v]) => `${t * 60},${o},${h},${l},${c},${v},${c * 0.99},NaN`);
    const b = parseOhlcvCsv(['time,open,high,low,close,Volume,Basis,Upper', ...rows].join('\n'), 'TV');
    expect(b.dialect).toBe('tradingview');
    expect(b.interval).toBe('1h');
    expect(barTime(b.d[0], b.interval)).toBe('2024-01-02 14:30');
    expect(b.v[1]).toBe(1001);
  });

  it('reads a TradingView export with ISO times and keeps the local clock time', () => {
    const rows = series(60, '2024-01-02T09:30:00Z').map(([t, o, h, l, c]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d}T${p.H}:${p.M}:00-05:00,${o},${h},${l},${c}`;
    });
    const b = parseOhlcvCsv(['time,open,high,low,close', ...rows].join('\n'), 'TV');
    expect(barTime(b.d[0], b.interval)).toBe('2024-01-02 09:30');
    expect(b.interval).toBe('1h');
  });

  it('reads Stooq daily, intraday and bulk ASCII files', () => {
    const daily = series(1440).map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d},${o},${h},${l},${c},${v}`;
    });
    const a = parseOhlcvCsv(['Date,Open,High,Low,Close,Volume', ...daily].join('\n'), 'S');
    expect(a.dialect).toBe('stooq');
    expect(a.interval).toBe('1d');

    const intra = series(5, '2024-01-02T15:30:00Z').map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d},${p.H}:${p.M}:00,${o},${h},${l},${c},${v}`;
    });
    const b = parseOhlcvCsv(['Date,Time,Open,High,Low,Close,Volume', ...intra].join('\n'), 'S');
    expect(b.dialect).toBe('stooq');
    expect(b.interval).toBe('5m');
    expect(barTime(b.d[2], b.interval)).toBe('2024-01-02 15:40');

    const ascii = series(60, '2024-01-02T09:00:00Z').map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `AAPL.US,60,${p.y}${p.m}${p.d},${p.H}${p.M}00,${o},${h},${l},${c},${v},0`;
    });
    const c = parseOhlcvCsv(['<TICKER>,<PER>,<DATE>,<TIME>,<OPEN>,<HIGH>,<LOW>,<CLOSE>,<VOL>,<OPENINT>', ...ascii].join('\n'), 'S');
    expect(c.dialect).toBe('stooq-ascii');
    expect(c.interval).toBe('1h');
    expect(barTime(c.d[0], c.interval)).toBe('2024-01-02 09:00');
    expect(c.c).toEqual(series(60).map((r) => r[4]));
  });

  it('reads MetaTrader 5 tab-separated exports and headerless MetaTrader 4 history', () => {
    const mt5 = series(60, '2024-01-02T00:00:00Z').map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return [`${p.y}.${p.m}.${p.d}`, `${p.H}:${p.M}:00`, o, h, l, c, v, 0, 12].join('\t');
    });
    const a = parseOhlcvCsv(['<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>', ...mt5].join('\n'), 'EURUSD');
    expect(a.dialect).toBe('metatrader5');
    expect(a.interval).toBe('1h');
    expect(a.v[3]).toBe(1003);

    const mt5daily = series(1440).map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return [`${p.y}.${p.m}.${p.d}`, o, h, l, c, v, 0, 12].join('\t');
    });
    expect(parseOhlcvCsv(['<DATE>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>', ...mt5daily].join('\n'), 'X').interval).toBe('1d');

    const mt4 = series(15, '2024-01-02T00:00:00Z').map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `${p.y}.${p.m}.${p.d},${p.H}:${p.M},${o},${h},${l},${c},${v}`;
    });
    const b = parseOhlcvCsv(mt4.join('\n'), 'EURUSD');
    expect(b.dialect).toBe('metatrader4');
    expect(b.interval).toBe('15m');
    expect(b.d).toHaveLength(40);
  });

  it('reads Binance klines with millisecond and microsecond times, with or without a header', () => {
    const k = (scale: number) =>
      series(60).map(([t, o, h, l, c, v]) => [t * 60000 * scale, o, h, l, c, v, (t + 60) * 60000 * scale - 1, v * c, 99, v / 2, (v * c) / 2, 0].join(','));
    const ms = parseOhlcvCsv(k(1).join('\n'), 'BTCUSDT');
    expect(ms.dialect).toBe('binance');
    expect(ms.interval).toBe('1h');
    expect(barTime(ms.d[1], ms.interval)).toBe('2024-01-02 01:00');
    const us = parseOhlcvCsv(k(1000).join('\n'), 'BTCUSDT');
    expect(us.d).toEqual(ms.d);
    const withHead = parseOhlcvCsv(['open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore', ...k(1)].join('\n'), 'X');
    expect(withHead.dialect).toBe('binance');
    expect(withHead.c).toEqual(ms.c);
  });

  it('reads plain headerless files, Nasdaq downloads with dollar signs and US dates, and quoted cells', () => {
    const plain = series(1440).map(([t, o, h, l, c, v]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d},${o},${h},${l},${c},${v}`;
    });
    expect(parseOhlcvCsv(plain.join('\n'), 'P').dialect).toBe('generic');

    const nasdaq = series(1440)
      .map(([t, o, h, l, c, v]) => {
        const p = parts(t);
        return `${p.m}/${p.d}/${p.y},$${c},${v},$${o},$${h},$${l}`;
      })
      .reverse();
    const b = parseOhlcvCsv(['Date,Close/Last,Volume,Open,High,Low', ...nasdaq].join('\n'), 'N');
    expect(b.c[0]).toBe(series(1440)[0][4]);
    expect(b.d[0]).toBe(Math.floor(series(1440)[0][0] / 1440));

    const quoted = series(1440).map(([t, o, h, l, c]) => {
      const d = new Date(t * 60000).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });
      return `"${d}","${(c * 1000).toLocaleString('en-US')}","${o * 1000}","${h * 1000}","${l * 1000}","1.5M"`;
    });
    const q = parseOhlcvCsv(['"Date","Price","Open","High","Low","Vol."', ...quoted].join('\n'), 'I');
    expect(q.c[0]).toBeCloseTo(series(1440)[0][4] * 1000, 6);
    expect(q.v[0]).toBe(1.5e6);
    expect(q.d[0]).toBe(Math.floor(series(1440)[0][0] / 1440));
  });

  it('settles day/month order from the file itself', () => {
    const rows = series(1440, '2024-01-10T00:00:00Z').map(([t, , , , c]) => {
      const p = parts(t);
      return `${p.d}/${p.m}/${p.y},${c}`;
    });
    const b = parseOhlcvCsv(['Date,Close', ...rows].join('\n'), 'D');
    expect(barTime(b.d[0])).toBe('2024-01-10');
    expect(b.d).toHaveLength(40);
  });

  it('finds weekly and monthly files', () => {
    const w = series(10080, '2020-01-06T00:00:00Z').map(([t, o, h, l, c]) => {
      const p = parts(t);
      return `${p.y}-${p.m}-${p.d},${o},${h},${l},${c}`;
    });
    expect(parseOhlcvCsv(['Date,Open,High,Low,Close', ...w].join('\n'), 'W').interval).toBe('1wk');
    const m = Array.from({ length: 40 }, (_, i) => `${2020 + Math.floor(i / 12)}-${pad((i % 12) + 1)}-01,${100 + i}`);
    expect(parseOhlcvCsv(['Date,Close', ...m].join('\n'), 'M').interval).toBe('1mo');
  });

  it('explains a file it cannot read', () => {
    const junk = Array.from({ length: 40 }, (_, i) => `x${i},y,z`).join('\n');
    expect(() => parseOhlcvCsv(`Name,Colour,Size\n${junk}`, 'J')).toThrow(/Date and Close/);
    const numbers = Array.from({ length: 40 }, (_, i) => `${i},${i + 1},${i + 2}`).join('\n');
    expect(() => parseOhlcvCsv(numbers, 'J')).toThrow(/no header row/);
  });
});

describe('CSV cells', () => {
  it('splits quoted cells that hold the delimiter', () => {
    expect(splitLine('"Jan 02, 2024","1,234.5",7', ',')).toEqual(['Jan 02, 2024', '1,234.5', '7']);
  });

  it('rejects dates that do not exist', () => {
    expect(parseDateCell('2024-02-30')).toBeNaN();
    expect(parseDateCell('2024.13.01')).toBeNaN();
    expect(parseDateCell('2024-02-29')).toBe(Date.UTC(2024, 1, 29) / 60000);
  });
});
