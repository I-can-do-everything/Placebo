import { useMemo, useState } from 'react';
import type { BacktestResult } from '../core/engine';
import type { Stats } from '../core/metrics';
import type { PlaceboResult } from '../core/placebo';
import type { Strategy } from '../core/strategy';
import { unitOf } from '../core/timeframe';
import type { SymbolBars } from '../lib/data';
import { num, pct, signedPct } from '../lib/format';
import { useMedia } from '../lib/useMedia';
import summary from '../validation/results/summary.json';
import { PlaceboFan, type FanData } from './Fan';
import { MIN_TRADES_TO_JUDGE, PLACEBO_RUNS } from './PlaceboTest';
import { MEASURED, VALIDATION_URL, statisticsRows } from './Reliability';
import { Evidence, Figure, TableCaption, ViewToggle } from './ui';

const TIMES = ['', '', 'twice', 'three times', 'four times', 'five times', 'six times', 'seven times', 'eight times', 'nine times', 'ten times'];

/** "more than three times as far", or null when the two falls are about the same. */
function howMuchFurther(rule: number, hold: number): string | null {
  if (!(rule < 0) || !(hold < 0)) return null;
  const r = hold / rule;
  if (r >= 2) return `more than ${TIMES[Math.min(10, Math.floor(r))]} as far`;
  if (r >= 1.25) return 'further';
  return null;
}

/** The headline and the one sentence under it. */
export function verdictWords(p: PlaceboResult | null, stats: Stats, label: string): { title: string; text: string } {
  if (!p || stats.trades === 0)
    return {
      title: 'The rule made no trades.',
      text: 'Its entry conditions never held in these years, so there is nothing to compare with the placebo runs. Loosen a condition or choose a wider range of years.',
    };
  const beat = Math.round(p.beat * p.runs);
  if (p.trades < MIN_TRADES_TO_JUDGE)
    return {
      title: `The rule made only ${p.trades} ${p.trades === 1 ? 'trade' : 'trades'}.`,
      text: `That is too few to tell skill from luck: the placebo test and the t-test both need at least ${MIN_TRADES_TO_JUDGE}. It beat ${beat} of ${p.runs} runs, which means little here. A longer period or a rule that trades more often would give the test something to work with.`,
    };
  const pv = num(p.pValue, 3);
  const first =
    p.pValue < 0.05
      ? `Timing this good would rarely come from chance (p = ${pv}).`
      : p.pValue < 0.2
        ? `That is some evidence, but random dates do as well often enough that it could be luck (p = ${pv}).`
        : `Random dates with the same trades did about as well, so the timing may be a placebo (p = ${pv}).`;
  let second: string;
  if (stats.totalReturn < stats.buyHoldReturn) {
    const further = howMuchFurther(stats.maxDrawdown, stats.buyHoldMaxDrawdown);
    second = ` Holding ${label} the whole time still made more, ${signedPct(stats.buyHoldReturn, 0)} against ${signedPct(stats.totalReturn, 0)}${further ? `, though it fell ${further} on the way` : ''}.`;
  } else {
    second = ` It also made more than holding ${label} the whole time, ${signedPct(stats.totalReturn, 0)} against ${signedPct(stats.buyHoldReturn, 0)}.`;
  }
  return { title: `The rule beat ${beat} of ${p.runs} placebo runs.`, text: first + second };
}

/** Builds the fan's data from the backtest and a placebo test run with `record`. */
export function fanData(bars: SymbolBars, result: BacktestResult, p: PlaceboResult, initial: number): FanData | null {
  if (!p.paths || !p.pathIndex) return null;
  return {
    index: p.pathIndex,
    paths: p.paths,
    rule: result.equity.map((v) => v / initial),
    days: Array.from(bars.d.slice(result.start, result.end)),
    samples: p.samples,
    actual: p.actual,
  };
}

const yearOf = (d: number) => new Date(Math.floor(d) * 86400000).getUTCFullYear();

/** The fan as a table: for each year end, the rule against the median and middle 90% of runs. */
function FanTable({ data }: { data: FanData }) {
  const rows = useMemo(() => {
    const out: { year: number; rule: number; mid: number; lo: number; hi: number }[] = [];
    for (let j = 0; j < data.index.length; j++) {
      const k = data.index[j];
      const next = data.index[j + 1];
      if (next != null && yearOf(data.days[next]) === yearOf(data.days[k])) continue;
      const vals = Float64Array.from(data.paths, (p) => p[j]).sort();
      const q = (x: number) => vals[Math.min(vals.length - 1, Math.round(x * (vals.length - 1)))];
      out.push({ year: yearOf(data.days[k]), rule: data.rule[k] - 1, mid: q(0.5) - 1, lo: q(0.05) - 1, hi: q(0.95) - 1 });
    }
    return out;
  }, [data]);
  return (
    <div className="scroll-thin max-h-[392px] overflow-auto" tabIndex={0} role="region" aria-label="Figure 1 as a table, scrollable">
      <table className="table-rule dense text-sm">
        <TableCaption className="sr-only">Growth since the start at each year end, the rule against the placebo runs</TableCaption>
        <thead className="sticky top-0 bg-paper">
          <tr>
            <th scope="col">Year end</th>
            <th scope="col" className="text-right">
              The rule
            </th>
            <th scope="col" className="text-right">
              Median run
            </th>
            <th scope="col" className="text-right">
              Middle 90% of runs
            </th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.map((r) => (
            <tr key={r.year}>
              <th scope="row" className="text-left font-normal text-ink-2">
                {r.year}
              </th>
              <td className="text-right text-ink">{signedPct(r.rule, 1)}</td>
              <td className="text-right text-ink-2">{signedPct(r.mid, 1)}</td>
              <td className="whitespace-nowrap text-right text-ink-2">
                {signedPct(r.lo, 0)} to {signedPct(r.hi, 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function VerdictView({
  bars,
  result,
  stats,
  placebo,
  strategy,
  label,
  initial,
  onAllStatistics,
}: {
  bars: SymbolBars;
  result: BacktestResult;
  stats: Stats;
  placebo: PlaceboResult | null;
  strategy: Strategy;
  label: string;
  initial: number;
  onAllStatistics: () => void;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const wide = useMedia('(min-width: 640px)');
  const words = verdictWords(placebo, stats, label);
  const data = useMemo(() => (placebo ? fanData(bars, result, placebo, initial) : null), [bars, result, placebo, initial]);
  const u = unitOf(bars.interval);
  const atLeast = placebo ? placebo.samples.filter((s) => s >= placebo.actual).length : 0;
  const count = statisticsRows(stats, result.equity[result.equity.length - 1], bars.interval).length;
  const takeProfitOnly = strategy.risk.takeProfitPct != null && strategy.risk.stopLossPct == null;

  return (
    <div className="grid grid-cols-1 gap-x-16 gap-y-12 pt-10 xl:grid-cols-[minmax(0,1fr)_256px]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="font-mono text-sm text-ink-3">Placebo test · {PLACEBO_RUNS} runs at random dates</p>
          {data && <ViewToggle value={view} onChange={setView} label="Show Figure 1 as" />}
        </div>
        <h1 className="mt-2 text-2xl font-medium tracking-[-0.01em] text-ink">{words.title}</h1>
        <p className="mt-3 max-w-[46rem] text-lg text-ink-2">{words.text}</p>

        {data ? (
          <Figure
            className="mt-10"
            n={1}
            caption={
              <>
                Growth of $1 for the rule (petrol) and for {PLACEBO_RUNS} runs of the same {placebo!.trades} {placebo!.trades === 1 ? 'trade' : 'trades'} at random dates (grey).
                {wide ? ` Dots at right: where each run finished, the median as a hairline, the ${atLeast} ${atLeast === 1 ? 'run' : 'runs'} that did at least as well as open circles.` : ''} On{' '}
                {summary.tickers} held-out tickers the test passed {MEASURED.placebo} of rules with no edge, close to the 5% it should.
                {takeProfitOnly && ` With a take profit and no stop loss, as here, it flagged ${MEASURED.placeboTarget}, so read a result near the line with care.`}{' '}
                <a className="link" href={VALIDATION_URL}>
                  How it was checked
                </a>
              </>
            }
          >
            {view === 'chart' ? (
              <PlaceboFan
                data={data}
                height={wide ? 392 : 280}
                marginal={wide ? 'mini' : 'none'}
                ariaLabel={`Growth of $1 for the rule and the ${PLACEBO_RUNS} placebo runs, ${u.label.toLowerCase()} bars. The rule finished at ${signedPct(placebo!.actual, 1)}; ${atLeast} runs did at least as well.`}
              />
            ) : (
              <FanTable data={data} />
            )}
          </Figure>
        ) : (
          <p className="mt-10 max-w-[46rem] border-t border-ink pt-4 text-ink-2">
            {stats.trades === 0
              ? 'Figure 1 appears once the rule makes a trade.'
              : 'The trades fill nearly every bar of the range, so there is no room to move them to random dates. Choose a wider range of years or a rule that holds for less time.'}
          </p>
        )}
      </div>

      <Evidence
        title="The evidence"
        rows={[
          { label: 'Total return', value: signedPct(stats.totalReturn, 1), sub: 'buy and hold', subValue: signedPct(stats.buyHoldReturn, 1) },
          { label: 'Annual return', value: pct(stats.cagr, 1), sub: 'buy and hold', subValue: pct(stats.buyHoldCagr, 1) },
          { label: 'Deepest fall', value: pct(stats.maxDrawdown, 1), sub: 'buy and hold', subValue: pct(stats.buyHoldMaxDrawdown, 1) },
          { label: 'Sharpe ratio', value: num(stats.sharpe), sub: 'Sortino', subValue: num(stats.sortino) },
          { label: 'Trades', value: stats.trades.toLocaleString(), sub: 'won', subValue: stats.trades ? pct(stats.winRate, 0) : '—' },
          {
            label: 't-test against holding',
            value: stats.trades ? `p = ${num(stats.excessPValue, 3)}` : '—',
            sub: 'average trade',
            subValue: stats.trades ? signedPct(stats.expectancy, 2) : '—',
          },
          { label: 'Time in market', value: pct(stats.exposure, 0), sub: 'average hold', subValue: stats.trades ? `${num(stats.avgBars, 1)} ${stats.avgBars === 1 ? u.one : u.many}` : '—' },
        ]}
        footer={
          <button type="button" className="link min-h-8" onClick={onAllStatistics}>
            All {count} statistics
          </button>
        }
      />
    </div>
  );
}
