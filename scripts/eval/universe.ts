/**
 * The evaluation universe: 70 liquid US stocks, ETFs across asset classes, and two crypto pairs.
 * Wide on purpose, so a check that passes here is not an artefact of one market or one decade.
 *
 * Tickers are assigned to a development half and a held-out half by their position in the
 * alphabetically sorted list (even positions develop, odd positions are held out). Anything
 * chosen while building the harness, such as which placebo-test variant to keep, is chosen on
 * the development half only; the reported calibration numbers come from the held-out half.
 */
export const UNIVERSE: { s: string; k: 'ETF' | 'Stock' | 'Crypto' }[] = [
  // Broad, sector, bond, commodity and international ETFs
  ...['SPY', 'QQQ', 'IWM', 'DIA', 'TLT', 'IEF', 'HYG', 'LQD', 'GLD', 'SLV', 'USO', 'DBC', 'EEM', 'EFA', 'EWJ', 'EWZ', 'FXI', 'VNQ'].map((s) => ({ s, k: 'ETF' as const })),
  ...['XLK', 'XLF', 'XLE', 'XLU', 'XLV', 'XLP', 'XLY', 'XLI', 'XLB', 'SMH'].map((s) => ({ s, k: 'ETF' as const })),
  // Large US stocks across sectors
  ...[
    'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AMD', 'NFLX', 'INTC', 'CSCO', 'ORCL', 'IBM',
    'JPM', 'BAC', 'C', 'WFC', 'GS', 'XOM', 'CVX', 'COP', 'KO', 'PG', 'JNJ', 'PFE', 'MRK', 'UNH', 'LLY',
    'WMT', 'HD', 'MCD', 'COST', 'NKE', 'SBUX', 'DIS', 'BA', 'CAT', 'GE', 'T', 'VZ',
  ].map((s) => ({ s, k: 'Stock' as const })),
  { s: 'BTC-USD', k: 'Crypto' },
  { s: 'ETH-USD', k: 'Crypto' },
];

const sorted = UNIVERSE.map((u) => u.s).sort();
export const DEV = sorted.filter((_, i) => i % 2 === 0);
export const HELD_OUT = sorted.filter((_, i) => i % 2 === 1);

/** First day requested from Yahoo Finance (2005-01-01), the same start as the bundled snapshot. */
export const FROM_DAY = Math.floor(Date.UTC(2005, 0, 1) / 86400000);
