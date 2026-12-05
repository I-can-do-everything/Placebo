/**
 * Builds the bundled symbol directory, public/data/symbols.json, used by the ticker search.
 * Run with: npm run symbols
 *
 * US stocks and ETFs come from the Nasdaq Trader symbol directory (every security listed on
 * Nasdaq, NYSE, NYSE American, NYSE Arca and Cboe), as republished nightly by the Datahub
 * "nasdaq-listings" and "nyse-other-listings" packages under ODC-PDDL. Indexes, currency
 * pairs, futures and crypto are hand-picked lists in this file; each is checked against Yahoo
 * Finance, which also supplies its name, and dropped if Yahoo has no prices for it.
 *
 * The raw files are cached in .cache/symbols (gitignored); only the compact directory is committed.
 * Warrants, rights, units, preferred shares, notes and test issues are left out, because they
 * are thinly traded and rarely what someone means by a ticker.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASKETS } from '../src/lib/baskets';

const ROOT = join(import.meta.dirname, '..');
const CACHE = join(ROOT, '.cache', 'symbols');
const OUT = join(ROOT, 'public', 'data', 'symbols.json');
mkdirSync(CACHE, { recursive: true });

export const SOURCES = {
  nasdaq: 'https://cdn.jsdelivr.net/gh/datasets/nasdaq-listings@main/data/nasdaq-listed-symbols.csv',
  other: 'https://cdn.jsdelivr.net/gh/datasets/nyse-other-listings@main/data/other-listed.csv',
};

// Hand-written names: Yahoo's own are truncated or carry the current contract month.
const INDEXES: [string, string][] = [
  ['^GSPC', 'S&P 500'], ['^DJI', 'Dow Jones Industrial Average'], ['^IXIC', 'Nasdaq Composite'], ['^NDX', 'Nasdaq-100'],
  ['^RUT', 'Russell 2000'], ['^NYA', 'NYSE Composite'], ['^VIX', 'Cboe Volatility Index (VIX)'], ['^SOX', 'PHLX Semiconductor Index'],
  ['^IRX', '13-week US Treasury bill yield'], ['^FVX', '5-year US Treasury yield'], ['^TNX', '10-year US Treasury yield'],
  ['^TYX', '30-year US Treasury yield'], ['DX-Y.NYB', 'US Dollar Index'], ['^FTSE', 'FTSE 100 (UK)'], ['^GDAXI', 'DAX (Germany)'],
  ['^FCHI', 'CAC 40 (France)'], ['^STOXX50E', 'Euro Stoxx 50'], ['^AEX', 'AEX (Netherlands)'], ['^IBEX', 'IBEX 35 (Spain)'],
  ['^SSMI', 'Swiss Market Index'], ['^N225', 'Nikkei 225 (Japan)'], ['^HSI', 'Hang Seng (Hong Kong)'], ['000001.SS', 'SSE Composite (Shanghai)'],
  ['^KS11', 'KOSPI (South Korea)'], ['^TWII', 'TAIEX (Taiwan)'], ['^BSESN', 'BSE Sensex (India)'], ['^NSEI', 'Nifty 50 (India)'],
  ['^AXJO', 'S&P/ASX 200 (Australia)'], ['^GSPTSE', 'S&P/TSX Composite (Canada)'], ['^BVSP', 'Ibovespa (Brazil)'], ['^MXX', 'IPC (Mexico)'],
  ['^STI', 'Straits Times Index (Singapore)'],
];
const CURRENCY: Record<string, string> = {
  USD: 'US dollar', EUR: 'Euro', GBP: 'British pound', JPY: 'Japanese yen', AUD: 'Australian dollar', NZD: 'New Zealand dollar',
  CAD: 'Canadian dollar', CHF: 'Swiss franc', CNY: 'Chinese yuan', HKD: 'Hong Kong dollar', SGD: 'Singapore dollar', INR: 'Indian rupee',
  KRW: 'South Korean won', MXN: 'Mexican peso', BRL: 'Brazilian real', ZAR: 'South African rand', TRY: 'Turkish lira', SEK: 'Swedish krona',
  NOK: 'Norwegian krone', PLN: 'Polish zloty',
};
const FX: [string, string][] = [
  'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP', 'EURJPY', 'GBPJPY', 'EURCHF', 'AUDJPY', 'EURAUD',
  'EURCAD', 'GBPCHF', 'AUDNZD', 'CADJPY', 'CHFJPY', 'USDCNY', 'USDHKD', 'USDSGD', 'USDINR', 'USDKRW', 'USDMXN', 'USDBRL', 'USDZAR',
  'USDTRY', 'USDSEK', 'USDNOK', 'USDPLN',
].map((p) => [`${p}=X`, `${CURRENCY[p.slice(0, 3)]} to ${CURRENCY[p.slice(3)]} (${p.slice(0, 3)}/${p.slice(3)})`]);
const FUTURES: [string, string][] = [
  ['ES=F', 'E-mini S&P 500 futures'], ['NQ=F', 'E-mini Nasdaq-100 futures'], ['YM=F', 'E-mini Dow futures'], ['RTY=F', 'E-mini Russell 2000 futures'],
  ['MES=F', 'Micro E-mini S&P 500 futures'], ['MNQ=F', 'Micro E-mini Nasdaq-100 futures'], ['CL=F', 'WTI crude oil futures'],
  ['BZ=F', 'Brent crude oil futures'], ['NG=F', 'Natural gas futures'], ['RB=F', 'RBOB gasoline futures'], ['HO=F', 'Heating oil futures'],
  ['GC=F', 'Gold futures'], ['SI=F', 'Silver futures'], ['HG=F', 'Copper futures'], ['PL=F', 'Platinum futures'], ['PA=F', 'Palladium futures'],
  ['ZC=F', 'Corn futures'], ['ZW=F', 'Chicago wheat futures'], ['KE=F', 'Kansas City wheat futures'], ['ZS=F', 'Soybean futures'],
  ['ZM=F', 'Soybean meal futures'], ['ZL=F', 'Soybean oil futures'], ['ZO=F', 'Oat futures'], ['KC=F', 'Coffee futures'], ['SB=F', 'Sugar No. 11 futures'],
  ['CC=F', 'Cocoa futures'], ['CT=F', 'Cotton futures'], ['OJ=F', 'Orange juice futures'], ['LE=F', 'Live cattle futures'], ['HE=F', 'Lean hog futures'],
  ['GF=F', 'Feeder cattle futures'], ['ZN=F', '10-year US Treasury note futures'], ['ZB=F', 'US Treasury bond futures'], ['ZF=F', '5-year US Treasury note futures'],
  ['ZT=F', '2-year US Treasury note futures'], ['UB=F', 'Ultra US Treasury bond futures'], ['6E=F', 'Euro futures'], ['6J=F', 'Japanese yen futures'],
  ['6B=F', 'British pound futures'], ['6A=F', 'Australian dollar futures'], ['6C=F', 'Canadian dollar futures'], ['6S=F', 'Swiss franc futures'],
  ['BTC=F', 'CME Bitcoin futures'], ['ETH=F', 'CME Ether futures'],
];
const CRYPTO = [
  'BTC', 'ETH', 'XRP', 'BNB', 'SOL', 'DOGE', 'TRX', 'ADA', 'LINK', 'AVAX', 'XLM', 'BCH', 'HBAR', 'LTC', 'DOT', 'XMR',
  'ETC', 'ATOM', 'FIL', 'NEAR', 'AAVE', 'ALGO', 'VET', 'ICP', 'SHIB', 'ARB', 'OP', 'INJ', 'MKR',
  'SAND', 'MANA', 'AXS', 'XTZ', 'EOS', 'FLOW', 'CRO', 'QNT', 'EGLD', 'THETA', 'ZEC', 'DASH', 'NEO', 'KAS',
].map((c) => `${c}-USD`);

const KINDS = ['Stock', 'ETF', 'Index', 'FX', 'Future', 'Crypto'] as const;
type Kind = (typeof KINDS)[number];

async function cached(name: string, url: string): Promise<string> {
  const f = join(CACHE, name);
  if (existsSync(f) && !process.argv.includes('--refresh')) return readFileSync(f, 'utf8');
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const text = await r.text();
  writeFileSync(f, text);
  return text;
}

/** Minimal CSV reader for these two files: quoted cells may hold commas. */
function readCsv(text: string): Record<string, string>[] {
  const lines = text.trim().split(/\r?\n/);
  const split = (l: string) => {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v.trim()])));
}

const EXCLUDE = /\b(warrants?|rights?|units?|preferred|preference|notes? due|debentures?|subordinated|depositary shares,? each representing a 1\/\d+|perpetual|% |when issued|contingent value)\b/i;

/** "Agilent Technologies, Inc. Common Stock" to "Agilent Technologies, Inc.". */
function cleanName(raw: string): string {
  return raw
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s+(Common Stock|Common Shares|Ordinary Shares|Class [A-C] Common Stock|Class [A-C] Ordinary Shares|American Depositary Shares?|ADS|Shares of Beneficial Interest|Common Units?|Ordinary Share)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(.*) \(The\)$/, 'The $1');
}

async function yahooName(symbol: string): Promise<{ name: string } | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; placebo/1.0)' } });
    if (r.status === 429) {
      await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
      continue;
    }
    if (!r.ok) return null;
    const j = (await r.json()) as any;
    const res = j?.chart?.result?.[0];
    const closes = res?.indicators?.quote?.[0]?.close ?? [];
    if (!res?.meta || !closes.some((x: number | null) => x != null)) return null;
    return { name: String(res.meta.longName ?? res.meta.shortName ?? symbol).replace(/\s+/g, ' ').trim() };
  }
  return null;
}

const rows = new Map<string, { s: string; n: string; k: Kind }>();

const nasdaq = readCsv(await cached('nasdaq-listed.csv', SOURCES.nasdaq));
for (const r of nasdaq) {
  if (r['Test Issue'] === 'Y' || r['NextShares'] === 'Y') continue;
  const sec = r['Security Name'] ?? '';
  if (EXCLUDE.test(sec)) continue;
  const s = r.Symbol;
  if (!s || /[^A-Z.]/.test(s)) continue;
  rows.set(s.replace('.', '-'), { s: s.replace('.', '-'), n: cleanName(r['Company Name'] || sec), k: r.ETF === 'Y' ? 'ETF' : 'Stock' });
}
const other = readCsv(await cached('other-listed.csv', SOURCES.other));
for (const r of other) {
  if (r['Test Issue'] === 'Y') continue;
  const sec = r['Security Name'] ?? '';
  if (EXCLUDE.test(sec)) continue;
  const s = r['ACT Symbol'];
  // "$" marks preferred series and other odd classes; a dot is a share class (BRK.B is BRK-B on Yahoo).
  if (!s || /[^A-Z.]/.test(s) || (s.includes('.') && !/^[A-Z]+\.[A-C]$/.test(s))) continue;
  const y = s.replace('.', '-');
  // This file's Company Name column is cut short for some issuers ("Coca"), so the security name is used.
  if (!rows.has(y)) rows.set(y, { s: y, n: cleanName(sec || r['Company Name']), k: r.ETF === 'Y' ? 'ETF' : 'Stock' });
}
console.log(`${rows.size} US stocks and ETFs`);

const curated: [Kind, [string, string | null][]][] = [
  ['Index', INDEXES],
  ['FX', FX],
  ['Future', FUTURES],
  ['Crypto', CRYPTO.map((c) => [c, null])],
];
const dropped: string[] = [];
for (const [k, list] of curated) {
  for (const [s, name] of list) {
    const y = await yahooName(s);
    if (!y) {
      dropped.push(s);
      continue;
    }
    // Crypto keeps Yahoo's name without the trailing "USD": "Bitcoin USD" is Bitcoin.
    rows.set(s, { s, n: name ?? y.name.replace(/\s+USD$/, ''), k });
    await new Promise((r) => setTimeout(r, 120));
  }
}
if (dropped.length) console.log(`Yahoo had no prices for: ${dropped.join(', ')}`);

// Search ranks bundled tickers first, then members of the preset baskets, then everything else.
const bundled = new Set((JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'index.json'), 'utf8')) as { assets: { s: string }[] }).assets.map((a) => a.s));
const inBasket = new Set(BASKETS.flatMap((b) => b.symbols));
const list = [...rows.values()].sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : 0));
const out = {
  updated: new Date().toISOString().slice(0, 10),
  kinds: KINDS,
  // [symbol, name, kind index, rank]: rank 2 is bundled, 1 is in a preset basket or a curated list.
  rows: list.map((r) => [r.s, r.n, KINDS.indexOf(r.k), bundled.has(r.s) ? 2 : inBasket.has(r.s) || (r.k !== 'Stock' && r.k !== 'ETF') ? 1 : 0]),
};
writeFileSync(OUT, JSON.stringify(out));
const counts = Object.fromEntries(KINDS.map((k) => [k, list.filter((r) => r.k === k).length]));
console.log(`Wrote ${list.length} symbols (${JSON.stringify(counts)}) to public/data/symbols.json, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
