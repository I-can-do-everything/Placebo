import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareDirectory, searchSymbols } from './symbols';
import { BASKETS, parseSymbolList } from './baskets';

const raw = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'public', 'data', 'symbols.json'), 'utf8'));
const dir = prepareDirectory(raw);
const top = (q: string, n = 3) => searchSymbols(dir, q, n).map((e) => e.s);

describe('the bundled symbol directory', () => {
  it('holds every kind of market and stays compact', () => {
    const kinds = new Set(dir.entries.map((e) => e.kind));
    for (const k of ['Stock', 'ETF', 'Index', 'FX', 'Future', 'Crypto']) expect(kinds.has(k)).toBe(true);
    expect(dir.entries.length).toBeGreaterThan(8000);
    expect(readFileSync(join(import.meta.dirname, '..', '..', 'public', 'data', 'symbols.json')).length).toBeLessThan(700_000);
    // sorted and unique, written the way Yahoo writes them
    const syms = dir.entries.map((e) => e.s);
    expect(new Set(syms).size).toBe(syms.length);
    expect(syms.every((s) => /^(?=.*[A-Z0-9])[A-Z0-9.\-^=]{1,15}$/.test(s))).toBe(true);
    expect(syms).toContain('BRK-B');
    expect(syms).not.toContain('BRK.B');
  });

  it('lists every preset basket member', () => {
    const syms = new Set(dir.entries.map((e) => e.s));
    for (const b of BASKETS) for (const s of b.symbols) expect(syms.has(s), `${b.key}: ${s}`).toBe(true);
  });
});

describe('symbol search', () => {
  it('puts an exact ticker first', () => {
    expect(top('aapl', 1)).toEqual(['AAPL']);
    expect(top('V', 1)).toEqual(['V']);
    expect(top('spy', 1)).toEqual(['SPY']);
  });

  it('finds companies and markets by name', () => {
    expect(top('apple')).toContain('AAPL');
    expect(top('bitcoin', 1)).toEqual(['BTC-USD']);
    expect(top('coca cola')).toContain('KO');
    expect(top('crude oil')).toContain('CL=F');
    expect(top('nikkei', 1)).toEqual(['^N225']);
    expect(top('s&p 500', 5)).toContain('^GSPC');
  });

  it('forgives missing punctuation in tickers', () => {
    expect(top('brkb', 1)).toEqual(['BRK-B']);
    expect(top('eurusd', 1)).toEqual(['EURUSD=X']);
    expect(top('gspc', 1)).toEqual(['^GSPC']);
    expect(top('btcusd', 1)).toEqual(['BTC-USD']);
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchSymbols(dir, '  ')).toEqual([]);
    expect(searchSymbols(dir, 'a', 5)).toHaveLength(5);
  });
});

describe('typed symbol lists', () => {
  it('splits on commas, spaces and new lines, drops repeats and flags bad entries', () => {
    expect(parseSymbolList('spy, qqq\nIWM  spy;brk-b ../x')).toEqual({ symbols: ['SPY', 'QQQ', 'IWM', 'BRK-B'], rejected: ['../X'] });
  });
});
