/**
 * Refreshes the bundled OHLCV snapshot in public/data. Run with: npm run data
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchYahooBars } from '../server/yahoo';

const UNIVERSE: { s: string; n: string; k: string }[] = [
  { s: 'SPY', n: 'SPDR S&P 500 ETF', k: 'ETF' },
  { s: 'QQQ', n: 'Invesco QQQ (Nasdaq-100)', k: 'ETF' },
  { s: 'IWM', n: 'iShares Russell 2000 ETF', k: 'ETF' },
  { s: 'DIA', n: 'SPDR Dow Jones Industrial Average ETF', k: 'ETF' },
  { s: 'TLT', n: 'iShares 20+ Year Treasury Bond ETF', k: 'ETF' },
  { s: 'GLD', n: 'SPDR Gold Shares', k: 'ETF' },
  { s: 'XLK', n: 'Technology Select Sector SPDR', k: 'ETF' },
  { s: 'XLF', n: 'Financial Select Sector SPDR', k: 'ETF' },
  { s: 'XLE', n: 'Energy Select Sector SPDR', k: 'ETF' },
  { s: 'SMH', n: 'VanEck Semiconductor ETF', k: 'ETF' },
  { s: 'EEM', n: 'iShares MSCI Emerging Markets ETF', k: 'ETF' },
  { s: 'AAPL', n: 'Apple Inc.', k: 'Stock' },
  { s: 'MSFT', n: 'Microsoft Corp.', k: 'Stock' },
  { s: 'NVDA', n: 'NVIDIA Corp.', k: 'Stock' },
  { s: 'AMZN', n: 'Amazon.com Inc.', k: 'Stock' },
  { s: 'GOOGL', n: 'Alphabet Inc. Class A', k: 'Stock' },
  { s: 'META', n: 'Meta Platforms Inc.', k: 'Stock' },
  { s: 'TSLA', n: 'Tesla Inc.', k: 'Stock' },
  { s: 'AMD', n: 'Advanced Micro Devices', k: 'Stock' },
  { s: 'NFLX', n: 'Netflix Inc.', k: 'Stock' },
  { s: 'JPM', n: 'JPMorgan Chase & Co.', k: 'Stock' },
  { s: 'XOM', n: 'Exxon Mobil Corp.', k: 'Stock' },
  { s: 'BTC-USD', n: 'Bitcoin', k: 'Crypto' },
  { s: 'ETH-USD', n: 'Ethereum', k: 'Crypto' },
];

const FROM = Math.floor(Date.UTC(2005, 0, 1) / 86400000);
const outDir = join(import.meta.dirname, '..', 'public', 'data');
mkdirSync(outDir, { recursive: true });
const index: { s: string; n: string; k: string; from: number; to: number; bars: number }[] = [];
for (const u of UNIVERSE) {
  try {
    const b = await fetchYahooBars(u.s, FROM);
    writeFileSync(join(outDir, `${u.s}.json`), JSON.stringify({ ...b, symbol: u.s, name: u.n }));
    index.push({ ...u, from: b.d[0], to: b.d[b.d.length - 1], bars: b.d.length });
    console.log(`✓ ${u.s.padEnd(8)} ${b.d.length} bars`);
  } catch (e) {
    console.error(`✗ ${u.s}: ${(e as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, 250));
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify({ updated: new Date().toISOString().slice(0, 10), assets: index }));
console.log(`Wrote ${index.length} assets.`);
