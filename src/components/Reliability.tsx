import { useMemo } from 'react';
import type { BacktestResult } from '../core/engine';
import { barsPerYearOf, type Stats } from '../core/metrics';
import { bootstrap, dailyReturns, probabilisticSharpe } from '../core/robust';
import { unitOf } from '../core/timeframe';
import { money, num, pct, signedPct } from '../lib/format';
import summary from '../validation/results/summary.json';
import { Block, ScrollTable, TableCaption } from './ui';

/**
 * Measured figures from the validation harness, as percentages for sentences. False-alarm rates
 * keep one decimal, as the landing and validation pages print them, since they are read against
 * a 5% target ("4.7%, close to the 5% it should", never "5%, close to the 5%").
 */
const P = (x: number) => `${Math.round(x * 100)}%`;
export const MEASURED = {
  placebo: pct(summary.placebo.falseAlarms.rate, 1),
  placeboTarget: pct(summary.placebo.targetFalseAlarms.rate, 1),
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

/** The least number of returns the bootstrap needs (see robust.ts). */
const MIN_RETURNS = 60;

/** Rough calendar length of the bootstrap's minimum and of one block, for each bar size. */
const SPAN: Record<string, { min: string; block: string }> = {
  '1d': { min: 'about three months', block: 'about a month' },
  '1wk': { min: 'a little over a year', block: 'about five months' },
  '1mo': { min: 'five years', block: 'a little under two years' },
  '1h': { min: 'about two weeks of US trading hours', block: 'about three US trading days' },
};

/** How the bootstrap is described for a bar size: its minimum span, its blocks and what was checked. */
export function bootstrapWords(interval: string | undefined, blockLength = summary.bootstrap.blockLength) {
  const u = unitOf(interval);
  const span = SPAN[interval ?? '1d'];
  const daily = (interval ?? '1d') === '1d';
  return {
    minimum: `${MIN_RETURNS} ${u.many}${span ? ` (${span.min})` : ''}`,
    blocks: `${blockLength} ${u.many}${span ? ` (${span.block})` : ''}`,
    checked: daily
      ? ''
      : ` That check was run on daily returns only, so how well the ranges hold on ${u.label.toLowerCase()} bars has not been measured.`,
  };
}

export function ReliabilityPanel({ stats, result, days, interval }: { stats: Stats; result: BacktestResult; days: number[]; interval?: string }) {
  const { boot, psr } = useReliability(result, days);
  const u = unitOf(interval);
  const words = bootstrapWords(interval, boot?.blockLength);
  if (!boot)
    return (
      <Block title="How sure these numbers are">
        <p className="max-w-[46rem] text-ink-2">The selected range is too short to estimate how much these figures could vary. Ranges appear once the backtest covers at least {words.minimum}.</p>
      </Block>
    );
  const rows: [string, string, string, string][] = [
    [
      'Annual return',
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
    ['Deepest fall', pct(stats.maxDrawdown), `${pct(boot.maxDrawdown.hi)} to ${pct(boot.maxDrawdown.lo)}`, 'A rough guide to how deep the worst fall could be over a period this long. In checks it was too narrow, so a deeper fall is more likely than the range suggests.'],
  ];
  return (
    <Block title="How sure these numbers are" subtitle={`Each figure is one draw from one history. The ranges show how much it could move if the same kind of ${u.many} had come in a different order.`}>
      <ScrollTable n={1} label="Table 1, ranges of the headline figures, scrollable" caption={<>Headline figures with their 90% ranges from resampling the rule's returns per {u.one}.</>}>
        <table className="table-rule min-w-[560px]">
          <TableCaption n={1} sr>Headline figures with their 90% ranges from resampling the rule's returns per {u.one}.</TableCaption>
          <thead>
            <tr>
              <th scope="col">Figure</th>
              <th scope="col" className="whitespace-nowrap text-right">
                This backtest
              </th>
              <th scope="col" className="text-right">
                90% range
              </th>
              <th scope="col">What it means</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, v, range, note]) => (
              <tr key={k}>
                <th scope="row" className="whitespace-nowrap text-left font-normal text-ink-2">
                  {k}
                </th>
                <td className="text-right font-mono text-ink">{v}</td>
                <td className="whitespace-nowrap text-right font-mono text-ink">{range}</td>
                <td className="text-sm text-ink-2">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
      <p className="mt-4 max-w-[48rem] text-sm text-ink-3">
        The ranges come from resampling the rule's own returns per {u.one} {boot.samples} times in blocks of {words.blocks}, which keeps calm and stormy stretches together. On simulated markets
        with known answers, ranges built this way from daily returns held the true Sharpe ratio in {MEASURED.sharpeCoverage} or more of ten-year trials, a little short of the 90% they aim for.
        {words.checked} The drawdown range is a rougher guide.{' '}
        <a className="link" href={VALIDATION_URL}>
          See how each statistic was checked
        </a>
      </p>
    </Block>
  );
}

/** Margin of error of a win rate, in percentage points, at 90% confidence. */
const winMargin = (p: number, n: number) => (n > 0 ? 1.645 * Math.sqrt((p * (1 - p)) / n) : NaN);

/** Every statistic with its value and a short, honest note on how far to trust it. */
export function statisticsRows(stats: Stats, final: number, interval?: string): { name: string; value: string; note: string }[] {
  const m = winMargin(stats.winRate, stats.trades);
  const u = unitOf(interval);
  return [
    { name: 'Final equity', value: money(final), note: 'Exact for this history, but a single history; see the ranges in Table 1.' },
    { name: 'Total return', value: signedPct(stats.totalReturn), note: 'Exact for this history; small changes to the rules or dates can move it a lot.' },
    { name: 'Annual return (CAGR)', value: pct(stats.cagr, 2), note: 'Uncertain by several points a year over a decade; see its range in Table 1.' },
    { name: 'Volatility (annualized)', value: pct(stats.volatility), note: `Fairly reliable: it is estimated from every ${u.one} in the test.` },
    { name: 'Sharpe ratio', value: num(stats.sharpe), note: 'Noisy: over ten years its 90% range is often a full point wide.' },
    { name: 'Sortino ratio', value: num(stats.sortino), note: `Noisier than the Sharpe ratio, because it rests on the losing ${u.many} only.` },
    { name: 'Calmar ratio', value: num(stats.calmar), note: 'Fragile: it divides by the single worst drawdown.' },
    { name: 'Deepest fall (max drawdown)', value: pct(stats.maxDrawdown), note: `One path’s worst fall; the same ${u.many} in another order give a different figure.` },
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
      note: `Measures each trade against what holding the market made on average over the same number of ${u.many}. It fired on ${MEASURED.tExcess} of strategies with no edge at p < 0.05.`,
    },
    {
      name: 't-test p-value, trades above zero',
      value: num(stats.pValue, 3),
      note: `Says whether trades made money, not whether the timing helped: it fired on ${MEASURED.tRaw} of strategies with no edge.`,
    },
    { name: 'Buy and hold annual return', value: pct(stats.buyHoldCagr, 2), note: 'Exact for this history.' },
    { name: 'Buy and hold deepest fall', value: pct(stats.buyHoldMaxDrawdown), note: 'Exact for this history.' },
  ];
}
