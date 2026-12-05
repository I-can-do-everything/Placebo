/**
 * Preset baskets for breadth testing. Membership is today's (or, for the Dow, as of the last
 * change listed below), so a test run back in time includes only companies that survived to be
 * members now. That survivorship flatters buy-and-hold more than it flatters timing rules, but
 * it is a bias all the same, and the page says so.
 */
export interface Basket {
  key: string;
  label: string;
  /** One sentence for the page about what is in it and what to keep in mind. */
  note: string;
  symbols: string[];
}

export const BASKETS: Basket[] = [
  {
    key: 'sectors',
    label: 'The 11 S&P 500 sector ETFs',
    note: 'The Select Sector SPDR funds. Real estate (XLRE) starts in 2015 and communication services (XLC) in 2018, so they hold fewer years.',
    symbols: ['XLB', 'XLC', 'XLE', 'XLF', 'XLI', 'XLK', 'XLP', 'XLRE', 'XLU', 'XLV', 'XLY'],
  },
  {
    key: 'dow',
    label: 'Dow Jones Industrial Average, 30 stocks',
    note: 'Members as of the November 2024 change (Nvidia and Sherwin-Williams in). Today’s members tested over past years are survivors, which flatters any long rule.',
    symbols: [
      'AAPL', 'AMGN', 'AMZN', 'AXP', 'BA', 'CAT', 'CRM', 'CSCO', 'CVX', 'DIS', 'GS', 'HD', 'HON', 'IBM', 'JNJ',
      'JPM', 'KO', 'MCD', 'MMM', 'MRK', 'MSFT', 'NKE', 'NVDA', 'PG', 'SHW', 'TRV', 'UNH', 'V', 'VZ', 'WMT',
    ],
  },
  {
    key: 'crypto',
    label: 'Ten large cryptocurrencies',
    note: 'Priced in US dollars and traded every day. Most have far shorter histories than Bitcoin, and they move closely together.',
    symbols: ['BTC-USD', 'ETH-USD', 'XRP-USD', 'BNB-USD', 'SOL-USD', 'DOGE-USD', 'ADA-USD', 'LINK-USD', 'LTC-USD', 'AVAX-USD'],
  },
  {
    key: 'assets',
    label: 'Asset classes, 14 ETFs',
    note: 'US and foreign shares, government and corporate bonds, gold, silver, oil, commodities and property, so a rule meets markets that behave differently.',
    symbols: ['SPY', 'QQQ', 'IWM', 'EFA', 'EEM', 'TLT', 'IEF', 'LQD', 'HYG', 'GLD', 'SLV', 'USO', 'DBC', 'VNQ'],
  },
  {
    key: 'fx',
    label: 'Major currency pairs',
    note: 'The seven most traded pairs against the US dollar. Yahoo has no volume for currencies, so volume rules never trigger on them.',
    symbols: ['EURUSD=X', 'GBPUSD=X', 'USDJPY=X', 'AUDUSD=X', 'NZDUSD=X', 'USDCAD=X', 'USDCHF=X'],
  },
  {
    key: 'futures',
    label: 'Commodity futures',
    note: 'Yahoo’s continuous front-month contracts. They jump at each roll from one contract to the next, which a real position would not earn or lose.',
    symbols: ['CL=F', 'NG=F', 'GC=F', 'SI=F', 'HG=F', 'ZC=F', 'ZW=F', 'ZS=F'],
  },
  {
    key: 'bundled',
    label: 'The 24 bundled tickers',
    note: 'The snapshot that ships with Placebo, so it loads at once and works offline.',
    symbols: [
      'SPY', 'QQQ', 'IWM', 'DIA', 'TLT', 'GLD', 'XLK', 'XLF', 'XLE', 'SMH', 'EEM', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL',
      'META', 'TSLA', 'AMD', 'NFLX', 'JPM', 'XOM', 'BTC-USD', 'ETH-USD',
    ],
  },
];

/** Largest basket a user may type in; each symbol is one request to Yahoo when not bundled. */
export const MAX_BASKET = 60;

/** Read a typed list: commas, spaces or new lines between tickers, duplicates removed, order kept. */
export function parseSymbolList(text: string): { symbols: string[]; rejected: string[] } {
  const seen = new Set<string>();
  const symbols: string[] = [];
  const rejected: string[] = [];
  for (const raw of text.toUpperCase().split(/[\s,;]+/)) {
    if (!raw) continue;
    if (!/^(?=.*[A-Z0-9])[A-Z0-9.\-^=]{1,15}$/.test(raw)) {
      rejected.push(raw);
      continue;
    }
    if (seen.has(raw)) continue;
    seen.add(raw);
    symbols.push(raw);
  }
  return { symbols, rejected };
}
