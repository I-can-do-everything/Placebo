<div align="center">

<img src="docs/banner.png" alt="Placebo: is your trading edge real, or just a placebo?" width="100%"/>

**Backtest a trading idea on any stock, ETF or crypto in 30 seconds, right in your browser,
and find out whether the edge is real or just a placebo.**

A no-code rule builder, 22 tested indicators, realistic execution with no look-ahead, and a parameter optimizer
that validates out-of-sample so you can tell an edge from curve-fitting. No Python, no signup, no data subscriptions.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/I-can-do-everything/L-AURA-Haute-Couture-Drape-Configurator)
[![Deploy to Cloudflare Pages](https://img.shields.io/badge/Deploy-Cloudflare%20Pages-f38020?logo=cloudflare&logoColor=white)](https://dash.cloudflare.com/?to=/:account/pages/new/provider/github)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

![Placebo](docs/main.png)

</div>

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
- **Total-return data:** OHLC is dividend- and split-adjusted.
- **Honesty checks:** a t-test on trade returns warns when results are indistinguishable from luck, and the optimizer reports **out-of-sample** performance, parameter stability, and whether you'd have beaten buy-and-hold.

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
| **Charting** | TradingView `lightweight-charts`: candles, overlays, oscillator panes with reference levels, and entry/exit markers labelled with trade P&L. |
| **Placebo test** | 500 random-entry placebo runs with matched trades, holding periods and costs, a histogram of their returns, and a p-value for your strategy. |
| **Analytics** | CAGR, Sharpe, Sortino, Calmar, max drawdown, win rate, profit factor, payoff, expectancy, exposure, streaks, MAE/MFE per trade, and the buy-and-hold comparison. |
| **Optimizer** | 1-D or 2-D grid search (up to 625 backtests), an interactive heatmap, and an **in-sample / out-of-sample split** with an overfitting verdict. Identical indicators are linked, so tuning `SMA(50)` updates the entry *and* exit rules together. |
| **7 templates** | Golden Cross, RSI(2) mean reversion, MACD trend, Bollinger dip, Donchian/Turtle breakout, Supertrend, ADX-filtered EMA cross. |
| **Data** | 24 bundled tickers (SPY, QQQ, IWM, sector ETFs, mega-caps, BTC and ETH) with daily OHLCV from 2005. **Any Yahoo Finance ticker** loads live through a serverless function. You can also upload a CSV from your broker, TradingView or Stooq. |
| **Portable** | The whole strategy lives in the URL, so share links reproduce the exact backtest. Export or import strategies as JSON and trades as CSV. |

<table>
<tr>
<td><img src="docs/equity.png" alt="Equity curve and drawdown"/></td>
<td><img src="docs/optimize.png" alt="Optimizer heatmap with out-of-sample validation"/></td>
</tr>
</table>

## Quick start

```bash
npm install
npm run dev     # http://localhost:5173 (live tickers work in dev too)
npm test        # indicator, engine and optimizer tests
npm run build   # static site in dist/
```

## Deploy for free

The app is static, plus one optional function (`/api/bars`) for tickers that aren't bundled.

- **Vercel:** import the repo. Vite is auto-detected, and `api/bars.ts` becomes a Vercel Function.
- **Cloudflare Pages:** connect the repo with build command `npm run build` and output `dist`. `functions/api/bars.ts` becomes a Pages Function. You can also run `npm run build && npx wrangler pages deploy`.
- **Any static host** (GitHub Pages, Netlify, S3): works with the bundled tickers and CSV upload.

`.github/workflows/refresh-data.yml` refreshes the bundled snapshot weekly.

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
  metrics.ts       performance statistics + significance test
  placebo.ts       placebo test against random entries with matched exposure
  optimize.ts      grid search with in-sample / out-of-sample validation
src/components/    React UI (rule builder, charts, results, optimizer)
server/yahoo.ts    shared OHLCV fetcher for both serverless adapters and the dev server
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
- Walk-forward optimization (rolling windows)
- Intraday timeframes
- Web Worker for large optimizations

Contributions are welcome. Please add tests for anything in `src/core`.

## Disclaimer
Educational software, not investment advice. Backtests are hypothetical and past performance does not predict
future results. Data comes from Yahoo Finance and is provided as-is.

## License
[MIT](LICENSE)
