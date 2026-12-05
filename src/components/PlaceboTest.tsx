import { useMemo, useState } from 'react';
import type { BacktestResult, Bars } from '../core/engine';
import { histogram, placeboTest, type PlaceboResult } from '../core/placebo';
import type { Strategy } from '../core/strategy';
import { num, pct, signedPct } from '../lib/format';
import { Legend, Notice, Panel, TooltipBox, ViewToggle } from './ui';
import { MEASURED, VALIDATION_URL } from './Reliability';
import summary from '../validation/results/summary.json';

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

export function PlaceboTest({
  bars,
  result,
  strategy,
  placebo,
  compact = false,
  showVerdict = true,
  headingLevel = 3,
  vsHold,
}: {
  bars: Bars;
  result: BacktestResult;
  strategy: Strategy;
  /** Pass a result computed elsewhere to avoid running the test twice. */
  placebo?: PlaceboResult | null;
  compact?: boolean;
  /** The verdict can be left out where the page already states it nearby. */
  showVerdict?: boolean;
  headingLevel?: 2 | 3 | 4;
  /** Lets the verdict mention when buying and holding made more. */
  vsHold?: { totalReturn: number; buyHoldReturn: number; symbol: string };
}) {
  const p = useMemo(() => (placebo !== undefined ? placebo : runPlacebo(bars, result, strategy)), [placebo, bars, result, strategy]);
  const [hover, setHover] = useState<number | null>(null);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const bins = useMemo(() => (p ? histogram(p.samples, compact ? 24 : 32, p.actual) : []), [p, compact]);

  if (!p)
    return (
      <Panel title="Placebo test" headingLevel={headingLevel}>
        <p className="text-sm text-ink-2">The placebo test needs at least one completed trade, and enough free bars around the trades to place them at random. Widen the date range or loosen the entry rules.</p>
      </Panel>
    );

  const max = Math.max(...bins.map((b) => b.count), 1);
  const lo = bins[0].lo;
  const hi = bins[bins.length - 1].hi;
  const markerX = Math.min(100, Math.max(0, ((p.actual - lo) / (hi - lo)) * 100));
  const verdict = placeboVerdict(p, vsHold);
  const actualBin = bins.findIndex((b) => p.actual >= b.lo && p.actual <= b.hi);
  const median = [...p.samples].sort((a, b) => a - b)[Math.floor(p.samples.length / 2)];

  return (
    <Panel
      headingLevel={headingLevel}
      title="Placebo test"
      subtitle={`${PLACEBO_RUNS} control runs keep your ${p.trades} trades, their holding periods, side, size and costs, and move only the entry dates to random points in the same window.`}
      right={!compact && <ViewToggle value={view} onChange={setView} label="Show placebo test as" />}
    >
      {showVerdict && (
        <Notice tone={verdict.tone} title={verdict.title} className="mb-4">
          {verdict.text}
        </Notice>
      )}
      {view === 'chart' ? (
        <figure className="m-0">
          <Legend
            items={[
              { color: 'var(--chart-2)', label: 'Placebo runs (control)', kind: 'rect' },
              { color: 'var(--chart-1)', label: 'Your strategy' },
            ]}
          />
          <div className={`relative mt-6 ${compact ? 'h-32' : 'h-40'}`} onMouseLeave={() => setHover(null)} role="img" aria-label="Histogram of placebo returns with your strategy marked">
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {bins.map((b, i) => (
                <div key={i} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)}>
                  <div
                    className="w-full rounded-t-[3px] transition-opacity duration-150"
                    style={{ height: `${(b.count / max) * 100}%`, minHeight: b.count ? 2 : 0, background: 'var(--chart-2)', opacity: hover === null || hover === i ? 0.75 : 0.35 }}
                  />
                </div>
              ))}
            </div>
            <div className="pointer-events-none absolute -top-5 bottom-0 w-0.5" style={{ left: `calc(${markerX}% - 1px)`, background: 'var(--chart-1)' }}>
              <span
                className={`absolute -top-0.5 whitespace-nowrap bg-surface px-1 font-mono text-xs text-ink ${markerX > 70 ? 'right-1.5' : 'left-1.5'}`}
              >
                You {signedPct(p.actual, 1)}
              </span>
            </div>
            {hover !== null && (
              <div className="pointer-events-none absolute z-10" style={{ left: `${Math.min(62, (hover / bins.length) * 100)}%`, top: 8 }}>
                <TooltipBox
                  title={`${signedPct(bins[hover].lo, 1)} to ${signedPct(bins[hover].hi, 1)}`}
                  rows={[
                    { color: 'var(--chart-2)', label: 'Placebo runs', value: `${bins[hover].count} of ${PLACEBO_RUNS}` },
                    ...(hover === actualBin ? [{ color: 'var(--chart-1)', label: 'Your strategy', value: signedPct(p.actual, 1) }] : []),
                  ]}
                />
              </div>
            )}
          </div>
          <div className="mt-1.5 flex justify-between border-t border-[var(--chart-axis)] pt-1 font-mono text-xs text-ink-2">
            <span>{signedPct(lo, 0)}</span>
            <span className="font-sans">Total return from the trades</span>
            <span>{signedPct(hi, 0)}</span>
          </div>
          <figcaption className="mt-2 text-sm text-ink-2">
            The median placebo run returned {signedPct(median, 1)} and your strategy returned {signedPct(p.actual, 1)}, which is better than {pct(p.beat, 0)} of the {PLACEBO_RUNS} runs. On{' '}
            {summary.tickers} tickers held back for checking, this test flagged {MEASURED.placebo} of strategies with no edge at p &lt; 0.05, where a well-calibrated test would flag 5%.
            {strategy.risk.takeProfitPct != null && strategy.risk.stopLossPct == null && ` With a take profit and no stop loss, as here, it flagged ${MEASURED.placeboTarget}, so treat a result near the line with extra care.`}{' '}
            <a className="link" href={VALIDATION_URL}>
              How it was checked
            </a>
            .
          </figcaption>
        </figure>
      ) : (
        <div className="scroll-thin max-h-80 overflow-auto rounded-md border border-line">
          <table className="w-full text-sm">
            <caption className="sr-only">Number of placebo runs in each return range</caption>
            <thead className="sticky top-0 bg-surface-2 text-left text-ink-2">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Return range
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Placebo runs
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Your strategy</span>
                </th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {bins.map((b, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    {signedPct(b.lo, 1)} to {signedPct(b.hi, 1)}
                  </td>
                  <td className="px-3 py-1.5 text-right">{b.count}</td>
                  <td className="px-3 py-1.5 font-sans text-ink-2">{i === actualBin ? `Your strategy (${signedPct(p.actual, 1)})` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
