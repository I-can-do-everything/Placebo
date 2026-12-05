import { useMemo } from 'react';
import type { BacktestResult } from '../core/engine';
import { barsPerYearOf, type Stats } from '../core/metrics';
import { bootstrap, dailyReturns, probabilisticSharpe } from '../core/robust';
import { money, num, pct, signedPct } from '../lib/format';
import summary from '../validation/results/summary.json';
import { Panel } from './ui';

/** Measured figures from the validation harness, as whole percentages for sentences. */
const P = (x: number) => `${Math.round(x * 100)}%`;
export const MEASURED = {
  placebo: P(summary.placebo.falseAlarms.rate),
  placeboTarget: P(summary.placebo.targetFalseAlarms.rate),
  tRaw: P(summary.tTest.raw.rate),
  tExcess: P(summary.tTest.excess.rate),
  sharpeCoverage: P(summary.bootstrap.sharpeCoverage),
  naive: P(summary.deflated.naive),
  deflated: P(summary.deflated.deflated),
};

export const VALIDATION_URL = '/validation/';

/**
 * Ranges for the headline figures from a block bootstrap of the strategy's daily returns, and the
 * chance that the true Sharpe ratio is above zero. Computed once per backtest.
 */
export function useReliability(result: BacktestResult, days: number[]) {
  return useMemo(() => {
    const r = dailyReturns(result.equity);
    const perYear = barsPerYearOf(days, result.start, result.end);
    return { boot: bootstrap(r, perYear, { samples: 500, blockLength: summary.bootstrap.blockLength, level: 0.9, seed: 7 }), psr: probabilisticSharpe(r) };
  }, [result, days]);
}

export function ReliabilityPanel({ stats, result, days }: { stats: Stats; result: BacktestResult; days: number[] }) {
  const { boot, psr } = useReliability(result, days);
  if (!boot)
    return (
      <Panel title="How sure these numbers are">
        <p className="text-sm text-ink-2">The selected range is too short to estimate how much these figures could vary. Ranges appear once the backtest covers at least three months.</p>
      </Panel>
    );
  const rows: [string, string, string, string][] = [
    [
      'CAGR',
      pct(stats.cagr),
      `${pct(boot.cagr.lo)} to ${pct(boot.cagr.hi)}`,
      boot.cagr.lo > 0 ? 'Positive across the whole range.' : boot.cagr.hi < 0 ? 'Negative across the whole range.' : 'The range includes losing money.',
    ],
    [
      'Sharpe ratio',
      num(stats.sharpe),
      `${num(boot.sharpe.lo)} to ${num(boot.sharpe.hi)}`,
      Number.isFinite(psr)
        ? `The chance that the true Sharpe ratio is above zero is ${psr > 0.99 ? 'above 99%' : psr < 0.01 ? 'below 1%' : `about ${pct(psr, 0)}`}.`
        : 'There are too few returns to judge.',
    ],
    ['Max drawdown', pct(stats.maxDrawdown), `${pct(boot.maxDrawdown.hi)} to ${pct(boot.maxDrawdown.lo)}`, 'A rough guide to how deep the worst fall could be over a period this long. In checks it was too narrow, so a deeper fall is more likely than the range suggests.'],
  ];
  return (
    <Panel
      title="How sure these numbers are"
      subtitle="Each figure is one draw from one history. The ranges show how much it could move if the same kind of days had come in a different order."
    >
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Headline figures with their ranges from resampling the daily returns</caption>
          <thead className="text-left text-ink-2">
            <tr className="border-b border-line">
              <th scope="col" className="py-2 pr-3 font-medium">
                Figure
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                This backtest
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                90% range
              </th>
              <th scope="col" className="py-2 font-medium">
                What it means
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, v, range, note]) => (
              <tr key={k} className="border-b border-line align-top">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink-2">
                  {k}
                </th>
                <td className="py-2 pr-3 text-right font-mono text-ink">{v}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right font-mono text-ink">{range}</td>
                <td className="py-2 text-ink-2">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm leading-6 text-ink-2">
        The ranges come from resampling the strategy's own daily returns {boot.samples} times in blocks of about a month, which keeps calm and stormy stretches together. On simulated markets with known
        answers, ranges built this way held the true Sharpe ratio in {MEASURED.sharpeCoverage} or more of ten-year trials, a little short of the 90% they aim for. The drawdown range is a rougher guide.{' '}
        <a className="link" href={VALIDATION_URL}>
          See how each statistic was checked
        </a>
        .
      </p>
    </Panel>
  );
}

/** Margin of error of a win rate, in percentage points, at 90% confidence. */
const winMargin = (p: number, n: number) => (n > 0 ? 1.645 * Math.sqrt((p * (1 - p)) / n) : NaN);

/** Every statistic with its value and a short, honest note on how far to trust it. */
export function statisticsRows(stats: Stats, final: number): { name: string; value: string; note: string }[] {
  const m = winMargin(stats.winRate, stats.trades);
  return [
    { name: 'Final equity', value: money(final), note: 'Exact for this history, but a single history; see the ranges above.' },
    { name: 'Total return', value: signedPct(stats.totalReturn), note: 'Exact for this history; small changes to the rules or dates can move it a lot.' },
    { name: 'CAGR', value: pct(stats.cagr, 2), note: 'Uncertain by several points a year over a decade; see its range above.' },
    { name: 'Volatility (annualized)', value: pct(stats.volatility), note: 'Fairly reliable: it is estimated from every day in the test.' },
    { name: 'Sharpe ratio', value: num(stats.sharpe), note: 'Noisy: over ten years its 90% range is often a full point wide.' },
    { name: 'Sortino ratio', value: num(stats.sortino), note: 'Noisier than the Sharpe ratio, because it rests on the losing days only.' },
    { name: 'Calmar ratio', value: num(stats.calmar), note: 'Fragile: it divides by the single worst drawdown.' },
    { name: 'Max drawdown', value: pct(stats.maxDrawdown), note: 'One path’s worst fall; the same days in another order give a different figure.' },
    { name: 'Trades', value: String(stats.trades), note: 'Exact. Below 20 trades none of the tests can tell skill from luck.' },
    {
      name: 'Win rate',
      value: pct(stats.winRate),
      note: Number.isFinite(m) ? `Within about ${num(m * 100, 0)} percentage points either way, given ${stats.trades} trades.` : 'Needs trades.',
    },
    { name: 'Average win', value: signedPct(stats.avgWin, 2), note: 'Can be swayed by a few large trades.' },
    { name: 'Average loss', value: signedPct(stats.avgLoss, 2), note: 'Can be swayed by a few large trades.' },
    { name: 'Payoff ratio', value: num(stats.payoff), note: 'Ratio of two averages, so it inherits the noise of both.' },
    { name: 'Profit factor', value: num(stats.profitFactor), note: 'Sensitive to the largest winners and losers.' },
    { name: 'Best trade', value: signedPct(stats.bestTrade), note: 'A single trade; it says little about the next one.' },
    { name: 'Worst trade', value: signedPct(stats.worstTrade), note: 'A single trade; a longer history usually holds a worse one.' },
    { name: 'Longest losing streak', value: String(stats.maxConsecLosses), note: 'Depends on the order the trades happened to come in.' },
    { name: 'Average bars held', value: num(stats.avgBars, 1), note: 'Exact for this history.' },
    { name: 'Time in market', value: pct(stats.exposure), note: 'Exact for this history.' },
    {
      name: 't-test p-value, trades beat holding',
      value: num(stats.excessPValue, 3),
      note: `Measures trades against holding the market for the same days. It fired on ${MEASURED.tExcess} of strategies with no edge at p < 0.05.`,
    },
    {
      name: 't-test p-value, trades above zero',
      value: num(stats.pValue, 3),
      note: `Says whether trades made money, not whether the timing helped: it fired on ${MEASURED.tRaw} of strategies with no edge.`,
    },
    { name: 'Buy and hold CAGR', value: pct(stats.buyHoldCagr, 2), note: 'Exact for this history.' },
    { name: 'Buy and hold max drawdown', value: pct(stats.buyHoldMaxDrawdown), note: 'Exact for this history.' },
  ];
}
