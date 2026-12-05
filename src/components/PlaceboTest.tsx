import type { BacktestResult, Bars } from '../core/engine';
import { placeboTest, type PlaceboResult } from '../core/placebo';
import type { Strategy } from '../core/strategy';
import { num, pct, signedPct } from '../lib/format';

export const PLACEBO_RUNS = 500;

/**
 * Below this many trades neither the t-test nor the placebo test can separate skill from luck,
 * so both checks share one threshold and the page states a single "too few trades" finding.
 */
export const MIN_TRADES_TO_JUDGE = 20;

export type Verdict = { tone: 'good' | 'warn' | 'bad'; title: string; text: string };

export const tooFewTrades = (trades: number): Verdict => ({
  tone: 'warn',
  title: 'Too few trades to judge',
  text: `${trades} ${trades === 1 ? 'trade is' : 'trades are'} not enough to tell skill from luck; both the significance test and the placebo test need at least ${MIN_TRADES_TO_JUDGE}. A longer period or a rule that trades more often would give them something to work with.`,
});

/**
 * Verdict on the placebo test, written as a finding. When `vsHold` is given and the rules made
 * less than simply holding, a pass says so too, because beating random timing is not the same
 * as being worth trading.
 */
export function placeboVerdict(p: PlaceboResult, vsHold?: { totalReturn: number; buyHoldReturn: number; symbol: string }): Verdict {
  if (p.trades < MIN_TRADES_TO_JUDGE) return tooFewTrades(p.trades);
  const trails = vsHold && vsHold.totalReturn < vsHold.buyHoldReturn;
  const holdNote = trails ? ` Even so, simply holding ${vsHold.symbol} made ${signedPct(vsHold.buyHoldReturn, 0)} against ${signedPct(vsHold.totalReturn, 0)} for the rules.` : '';
  if (p.pValue < 0.05)
    return trails
      ? {
          tone: 'warn',
          title: 'Beats random timing, but not buy and hold',
          text: `The strategy did better than ${pct(p.beat, 0)} of the placebo runs (p = ${num(p.pValue, 3)}), so its entry timing adds something over random entries with the same time in the market.${holdNote}`,
        }
      : {
          tone: 'good',
          title: 'Beats random timing',
          text: `The strategy did better than ${pct(p.beat, 0)} of the placebo runs (p = ${num(p.pValue, 3)}), so the timing of its entries looks like it adds something beyond simply being in the market.`,
        };
  if (p.pValue < 0.2)
    return {
      tone: 'warn',
      title: 'Weak evidence',
      text: `The strategy did better than ${pct(p.beat, 0)} of the placebo runs (p = ${num(p.pValue, 2)}). That is some evidence, but random entries match it often enough that it could be luck.${holdNote}`,
    };
  return {
    tone: 'bad',
    title: 'No better than random timing',
    text: `The strategy did better than only ${pct(p.beat, 0)} of the placebo runs (p = ${num(p.pValue, 2)}). Random entries with the same exposure do about as well, so the rules may be a placebo.`,
  };
}

/**
 * The placebo test: the real strategy's compounded trade return against a histogram of
 * random-entry runs with the same trades, holding periods, side, size and costs.
 */
export function runPlacebo(bars: Bars, result: BacktestResult, strategy: Strategy) {
  return placeboTest(bars, result, strategy, { runs: PLACEBO_RUNS, seed: 42 });
}
