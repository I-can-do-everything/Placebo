<div align="center">

<img src="docs/banner.png" alt="Placebo: does your trading rule beat random timing?" width="100%"/>

**Backtest a trading rule on a stock, ETF or crypto pair in your browser and find out whether
it beats random timing, or whether the edge is just a placebo.**

You write the entry and exit rules without code, Placebo replays them day by day with next-open fills and real
costs, and then it compares the result against 500 random-entry strategies and checks the best settings on data
the optimizer never saw. There is nothing to install, no account and no data subscription.

**[Open Placebo at placebo-mu.vercel.app](https://placebo-mu.vercel.app)**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/I-can-do-everything/placebo)
[![Deploy to Cloudflare Pages](https://img.shields.io/badge/Deploy-Cloudflare%20Pages-f38020?logo=cloudflare&logoColor=white)](https://dash.cloudflare.com/?to=/:account/pages/new/provider/github)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

![Placebo](docs/main.png)

</div>

## Using it

Open the site and choose **Open Placebo**, or go straight to `/app/`. It opens on the worked example from the home
page, the RSI(2) mean-reversion rule on SPY, so there is a verdict on screen straight away. The column on the left
states the rule as three sentences (Trade, Buy, Sell), and every underlined word is a control: the market (24 are
bundled, any other Yahoo Finance symbol is fetched live, or you can upload a price file), hourly, daily, weekly or
monthly bars, the years, each indicator, threshold and time limit. Stops, a profit target, position size and trading
costs wait in one folded row below. The main area updates as you edit. The Verdict tab answers first, in one sentence,
with Figure 1: your rule's growth of $1 drawn through the grey cloud of its 500 placebo runs, and the evidence beside
it. Price and trades, Statistics and Trades show the detail and export the trades as CSV. Optimize and validate sweeps
one or two settings on the earlier part of the history, tests the winner on the later part and reports the deflated
Sharpe ratio, the probability of overfitting and a walk-forward check. Across markets runs the same rule on a basket
such as the 11 sector ETFs, the Dow 30 or ten large cryptocurrencies, with a placebo test for each and a combined test,
and Live signal replays the rule to the latest bar on delayed quotes. **Copy link** puts the whole strategy in a URL
you can share, and the theme switch in the header follows your system setting until you pick Light or Dark.

## Why the name

In medicine, a placebo-controlled trial is how you tell a real effect from wishful thinking. Most backtests skip
that step: a strategy looks brilliant on the chart, and nobody checks whether it would have done just as well
by luck, or only because its settings were tuned to the past. Placebo is a backtester built around that check.

## The problem

"Would buying SPY when RSI(2) < 10 have worked?" should take seconds to answer. Today it means a Python
environment, a data source, pandas wrangling, and getting execution details right (most hobby backtests
accidentally trade on the same bar's close they computed the signal from).

Placebo gets the details right by default:

- **No look-ahead:** signals evaluate on the bar's close and orders fill at the **next open**.
- **Real costs:** commission and slippage on every fill.
- **Intrabar risk management:** stops and targets check the bar's high and low, and a gap through a stop fills at the open. If the stop and target both hit in one bar, the stop wins.
- **Ties are ties:** rule comparisons treat two values that agree to ten significant digits as equal, so a signal never depends on the last binary digit of a rounding error.
- **No free lunch on shorts:** a short whose losses use up all the capital is closed at that day's close, as a margin call would, and an account with nothing left opens no more trades.
- **Total-return data:** OHLC is dividend- and split-adjusted.
- **Honesty checks:** a t-test asks whether trades beat holding the market for the same days, 90% ranges show how far the CAGR and Sharpe ratio could move (with a rougher range for the drawdown), and the optimizer reports **out-of-sample** performance, the deflated Sharpe ratio, the probability of backtest overfitting and an optional walk-forward check.
- **Checked, not assumed:** every indicator and every trade is checked against TA-Lib and a separately written engine on 70 tickers, and every test was run on thousands of strategies with no edge to measure its false-alarm rate. See [VALIDATION.md](VALIDATION.md) or `/validation/` on the site.

## The placebo test

Every backtest gets a placebo-controlled trial. Placebo runs 500 copies of your strategy that keep everything
except *when* it trades: the same number of trades, the same holding periods, side, position size and costs, but
entries on random dates. If your rules can't clearly beat random timing with the same market exposure, the edge
is probably a placebo. Unlike the t-test on trade returns, this permutation test makes no assumption about how
returns are distributed.

<img src="docs/placebo.png" alt="Placebo test: your strategy against 500 random-entry placebos"/>

## Features

| | |
|---|---|
| **Rule builder** | Entry and exit groups with ALL/ANY logic. Compare price, any indicator output, or a number with *crosses above*, *crosses below*, *is above* or *is below*. Long or short. |
| **22 indicators** | SMA, EMA, WMA, Bollinger Bands (+%B, width), Keltner, Donchian, rolling VWAP, Supertrend, Parabolic SAR, RSI, MACD, Stochastic, ADX/DMI, ATR, ATR%, CCI, ROC, Williams %R, MFI, Z-score, OBV, Volume SMA. |
| **Risk management** | Stop loss, take profit, trailing stop, max holding period, position size (% of equity). |
| **Charting** | TradingView `lightweight-charts`: monochrome candles (hollow up, filled down), indicator overlays, oscillator panes with reference levels, and entry and exit markers, with exits labelled by their return wherever there is room. |
| **Placebo test** | 500 random-entry placebo runs with matched trades, holding periods and costs, a histogram of their returns, and a p-value for your strategy. |
| **Analytics** | CAGR, Sharpe, Sortino, Calmar, max drawdown, win rate, profit factor, payoff, expectancy, exposure, streaks, MAE/MFE per trade, and the buy-and-hold comparison. |
| **Optimizer** | 1-D or 2-D grid search (up to 625 backtests), an interactive heatmap, and an **in-sample / out-of-sample split** with an overfitting verdict. Identical indicators are linked, so tuning `SMA(50)` updates the entry *and* exit rules together. |
| **7 templates** | Golden Cross, RSI(2) mean reversion, MACD trend, Bollinger dip, Donchian/Turtle breakout, Supertrend, ADX-filtered EMA cross. |
| **Data** | 24 bundled tickers (SPY, QQQ, IWM, sector ETFs, mega-caps, BTC and ETH) with daily OHLCV from 2005. **Any Yahoo Finance ticker** loads live through a serverless function, found with a search over a bundled directory of about 11,800 US stocks, ETFs, indexes, currency pairs, futures and cryptocurrencies. |
| **Bar sizes** | Hourly (about two years, live from Yahoo), daily, weekly and monthly bars. Weekly and monthly bars are built in the browser from daily ones; annualizing follows the bar size. |
| **Breadth testing** | Run the rules on a preset basket or your own list of up to 60 tickers in a Web Worker. Each market gets its own placebo test, and the basket gets a combined placebo test that allows for markets moving together, repeated without the best market so a one-ticker edge is called out. |
| **Live signal** | Where the rules stand today: the position the backtest would hold, the order the latest close gives for the next open, the last signal, and for each condition the close that would flip it. Prices refresh once a minute while the market trades and the tab is in view (with backoff on errors and a pause button), signals on a bar still trading are marked provisional, and opt-in browser notifications fire when the signal changes. A basket can be watched alongside. |
| **Price files** | Upload exports from Yahoo Finance, TradingView, Stooq (including bulk ASCII), MetaTrader 4 and 5, Binance klines, European semicolon files and most brokers, at any bar size from minutes to months. |
| **Portable** | The whole strategy lives in the URL, so share links reproduce the exact backtest. Export or import strategies as JSON and trades as CSV. |
| **Readable and accessible** | Light and dark themes (following your system setting, with a manual switch), keyboard support throughout, a text summary and table view for every chart, and color pairs checked against WCAG 2.2 AA. |

<table>
<tr>
<td><img src="docs/equity.png" alt="Equity curve and drawdown"/></td>
<td><img src="docs/optimize.png" alt="Optimizer heatmap with out-of-sample validation"/></td>
</tr>
</table>

## Quick start

```bash
npm install
npm run dev     # landing page at http://localhost:5173/, the backtester at /app/ (live tickers work in dev too)
npm test        # indicator, engine, bar sizes, breadth, live monitor, optimizer, link validation, CSV dialects, search, /api/bars and /api/quote tests
npm run build   # static site in dist/
npm run eval    # the validation harness (downloads 70 tickers into .cache/, about 30 minutes); see VALIDATION.md
```

The site has three pages. The landing page at `/` explains the tool and shows a live placebo test computed
in the browser, the backtester itself lives at `/app/`, and `/validation/` shows how every statistic was checked.
They are built by Vite as separate entry points (`index.html`, `app/index.html` and `validation/index.html`). Links shared before the move, which look like `/#s=SPY&q=...`, are
forwarded to `/app/` with their hash and query intact by `public/forward.js` before the landing page paints.
Only URLs whose `q=` decodes to a strategy are forwarded, so tracking parameters that social sites add (such as
`?s=20`) leave visitors on the landing page.

## Deploy for free

The site is static, plus two optional functions: `/api/bars` for tickers that aren't bundled and `/api/quote` for
the live signal tab. The build
writes `dist/index.html` (landing), `dist/app/index.html` (backtester) and `dist/validation/index.html`; both
hosts serve directory index files directly, so no rewrites are needed.

- **Vercel:** import the repo. Vite is auto-detected, and `api/bars.ts` and `api/quote.ts` become Vercel Functions. Security and cache headers come from `vercel.json`.
- **Cloudflare Pages:** connect the repo with build command `npm run build` and output `dist`. `functions/api/bars.ts` and `functions/api/quote.ts` become Pages Functions, and `public/_headers` sets the same headers as `vercel.json`. You can also run `npm run build && npx wrangler pages deploy`.
- **Any static host** (GitHub Pages, Netlify, S3): works with the bundled tickers and CSV upload, as long as `/app/` serves `app/index.html`.

Both header files ship a strict Content Security Policy (`script-src 'self'`, no inline scripts or styles), so the
theme and legacy-link scripts are small files in `public/` rather than inline snippets. Keep the two files in sync
when you change either.

`.github/workflows/refresh-data.yml` refreshes the bundled snapshot weekly. Both workflows pin their actions to
commit SHAs (Dependabot keeps them current), and the refresh job installs dependencies without running their
install scripts and only receives write access in the step that pushes.

### The `/api/quote` function and real-time quotes

The Live signal tab calls `/api/quote?symbol=SPY` (or `&interval=1h`), which returns the latest price and the last
month of daily bars (or five days of hourly bars) from Yahoo Finance, so the page can bring an older history up
to date. It follows the same rules as `/api/bars`: same origin only, one canonical URL per ticker, an 8-second
upstream timeout and generic errors. Answers are cached for 30 seconds while the market trades, until the open
before it, and for 10 minutes after the close, so the number of visitors does not change the number of upstream
calls. Yahoo's quotes can trail the market by up to 15 to 20 minutes depending on the exchange, and the page says so.

Real-time prices for US stocks and ETFs are optional. Sign up for a free key at
[finnhub.io](https://finnhub.io/register) (the free plan allows 60 calls a minute) and set it as the server-side
environment variable `FINNHUB_API_KEY`: in Vercel under Project Settings, Environment Variables; in Cloudflare Pages
as an encrypted variable under Settings, Variables and Secrets; locally with `FINNHUB_API_KEY=... npm run dev`. The
key stays on the server and is never sent to the browser. Without it, or whenever Finnhub fails, refuses or does
not know a ticker, the answer comes from Yahoo alone and is labelled as delayed. No fetch target is added to the
page's Content Security Policy, because the browser only ever talks to its own origin.

Browser notifications use the Notification API and need no server: the page asks for permission only when you
press Turn on alerts, and checks run only while the tab stays open (every five minutes when it is in the
background).

### The `/api/bars` function

The function is a thin, same-origin proxy to Yahoo Finance's chart endpoint, for daily bars
(`/api/bars?symbol=SPY`) and hourly ones (`/api/bars?symbol=SPY&interval=1h`, cached for 30 minutes). Bar times are
the exchange's local time, using the exchange's time zone for each bar so daylight saving time is handled. It sends no CORS header, so
other websites cannot read it from their visitors' browsers. Each ticker has exactly one URL: lower case, extra
spaces or extra parameters get a 301 to `/api/bars?symbol=TICKER`, so the CDN keeps one cache entry per ticker.
Prices are cached for 12 hours and unknown tickers for 10 minutes; the upstream call times out after 8 seconds
and returns a generic message. On Cloudflare Pages the function stores responses with the Cache API, because
Pages Functions output is not cached by the CDN on its own. Cloudflare documents the Cache API as working on
custom domains, so the caching may not show on a `*.pages.dev` hostname. If you want a hard per-visitor limit as well, both hosts offer a
free rate-limiting rule for `/api/*` in their dashboards (Vercel Firewall, Cloudflare WAF).

Strategies that arrive from a link or an **Open JSON** file are validated in `src/lib/validate.ts` before they
reach the builder or the engine: unknown indicators, malformed rules and wrong types are rejected with a notice,
and out-of-range numbers are moved to the nearest value the UI allows.

## Strategy format

Strategies are plain JSON, so they're easy to generate, diff and share:

```json
{
  "name": "RSI(2) Mean Reversion",
  "side": "long",
  "entry": { "logic": "all", "rules": [
    { "left": { "type": "indicator", "id": "RSI", "params": [2], "output": "value" }, "op": "lt", "right": { "type": "number", "value": 10 } },
    { "left": { "type": "price", "field": "close" }, "op": "gt", "right": { "type": "indicator", "id": "SMA", "params": [200], "output": "value" } }
  ]},
  "exit": { "logic": "any", "rules": [
    { "left": { "type": "indicator", "id": "RSI", "params": [2], "output": "value" }, "op": "gt", "right": { "type": "number", "value": 70 } }
  ]},
  "risk": { "stopLossPct": null, "takeProfitPct": null, "trailingStopPct": null, "maxBars": 10 },
  "sizePct": 100,
  "costs": { "commissionBps": 1, "slippageBps": 2 }
}
```

## Architecture

```
src/core/          framework-free TypeScript, fully unit-tested
  indicators.ts    22 indicators + registry (params, outputs, pane, levels)
  strategy.ts      rule model, evaluation, linked tunable params, templates
  engine.ts        bar-by-bar execution engine (next-open fills, intrabar stops)
  metrics.ts       performance statistics + significance tests
  stats.ts         distribution functions (normal, Student t), moments, seeded random numbers
  robust.ts        bootstrap ranges, probabilistic and deflated Sharpe ratio, probability of backtest overfitting
  placebo.ts       placebo test against random entries with matched exposure
  timeframe.ts     bar sizes: resampling to weeks and months, bar-size detection, annualizing, bar times
  breadth.ts       the same strategy across a basket, with the combined placebo test
  monitor.ts       the live monitor: state at the latest bar, joining fresh bars on, and the close that flips each rule
  optimize.ts      grid search with in-sample / out-of-sample validation, and walk-forward optimization
src/components/    React UI (rule builder, ticker search, charts, results, optimizer, breadth)
src/workers/       Web Worker that runs breadth tests off the main thread
src/lib/csv.ts     price-file dialects; src/lib/symbols.ts and baskets.ts for the search and the presets
scripts/fetch-symbols.ts  builds public/data/symbols.json (npm run symbols)
src/landing/       landing page
src/validation/    validation page and the compact results it shows (results/*.json, written by npm run eval)
scripts/eval/      the validation harness: data download, Python reference check, calibration and overfitting studies
src/index.css      design tokens for the light and dark themes (colors, type scale, radii)
public/theme.js    sets the theme before first paint; public/forward.js forwards old share links to /app/
server/yahoo.ts    shared OHLCV fetcher for both serverless adapters and the dev server
server/quote.ts    latest price for the live monitor, with the optional Finnhub provider
api/  functions/   Vercel and Cloudflare adapters
```

The engine has no UI dependencies. Use `src/core` as a library in Node or the browser:

```ts
import { runBacktest } from './src/core/engine';
import { computeStats } from './src/core/metrics';
const result = runBacktest(bars, strategy, { initialCapital: 10_000 });
console.log(computeStats(result, bars.d));
```

## Roadmap ideas
- Multi-symbol portfolio backtests and rotation strategies
- Web Worker for large optimizations

Contributions are welcome. Please add tests for anything in `src/core`.

## Disclaimer
Educational software, not investment advice. Backtests are hypothetical and past performance does not predict
future results. Data comes from Yahoo Finance and is provided as-is.

## Data sources

Prices come from the Yahoo Finance chart API (Yahoo's terms, personal use), and live US quotes optionally from
Finnhub's free quote API when the deployment sets a key. The ticker search uses the Nasdaq
Trader symbol directory of US-listed stocks and ETFs, as republished by Datahub under the ODC public domain
dedication, plus hand-picked indexes, currency pairs, futures and cryptocurrencies checked against Yahoo. The full
list, with URLs, licences and where each file lives, is in the DATA_SOURCES section of [VALIDATION.md](VALIDATION.md).

## License
[MIT](LICENSE)

## Author
Placebo is built by **Murtaza Qureshi**, a software solutions developer who works as a full-stack developer,
AI/ML engineer and creative designer.

- GitHub: [I-can-do-everything](https://github.com/I-can-do-everything)
- LinkedIn: [murtaza-qureshi](https://www.linkedin.com/in/murtaza-qureshi/)
- Website: [murtaza-qureshi.vercel.app](https://murtaza-qureshi.vercel.app/)
