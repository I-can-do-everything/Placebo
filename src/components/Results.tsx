import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from 'lucide-react';
import type { BacktestResult, Trade } from '../core/engine';
import type { Stats } from '../core/metrics';
import type { SymbolBars } from '../lib/data';
import type { Theme } from '../lib/theme';
import { dayISO, money, num, pct, signedPct } from '../lib/format';
import { barTime, unitOf } from '../core/timeframe';
import { Button, Kpi, Notice, Panel } from './ui';
import { EquityChart } from './Charts';
import { ReliabilityPanel, statisticsRows } from './Reliability';
import { MIN_TRADES_TO_JUDGE, PlaceboTest, placeboVerdict, tooFewTrades, type Verdict } from './PlaceboTest';
import type { PlaceboResult } from '../core/placebo';
import type { Strategy } from '../core/strategy';

/**
 * Finding on the t-test of trade returns against what holding the market made on average over the
 * same number of bars (the window's average drift, not the market's return on the trade's own
 * bars). The plain
 * "mean above zero" version fired on most strategies in a rising market, skill or not, so the
 * finding uses the market-adjusted one (see VALIDATION.md).
 */
function significance(stats: Stats, label: string, interval?: string): Verdict {
  const u = unitOf(interval);
  if (stats.trades < MIN_TRADES_TO_JUDGE) return tooFewTrades(stats.trades);
  if (stats.excessPValue < 0.05)
    return {
      tone: 'good',
      title: 'Trades beat holding the market',
      text: `On average each trade made more than holding ${label} would have made on average over the same number of ${u.many}. A one-sided t-test puts the chance of that with no timing skill at p = ${num(stats.excessPValue, 3)}. Check it on unseen data on the Optimize tab before trusting it.`,
    };
  return {
    tone: 'bad',
    title: 'Trades did not clearly beat holding the market',
    text: `Measured against what holding ${label} made on average over the same number of ${u.many}, the average trade could easily be noise (one-sided t-test, p = ${num(stats.excessPValue, 2)}).`,
  };
}

export function Results({
  bars,
  result,
  stats,
  initial,
  strategy,
  placebo,
  theme,
  label,
}: {
  bars: SymbolBars;
  result: BacktestResult;
  stats: Stats;
  initial: number;
  strategy: Strategy;
  /** Computed once per backtest by the caller, so renaming or re-theming never re-runs it. */
  placebo: PlaceboResult | null;
  theme: Theme;
  /** How the market is named in sentences: a ticker or an uploaded file. */
  label: string;
}) {
  const vsHold = { totalReturn: stats.totalReturn, buyHoldReturn: stats.buyHoldReturn, symbol: label };
  const findings: Verdict[] =
    stats.trades < MIN_TRADES_TO_JUDGE ? [tooFewTrades(stats.trades)] : [significance(stats, label, bars.interval), ...(placebo ? [placeboVerdict(placebo, vsHold)] : [])];
  const final = result.equity[result.equity.length - 1];
  const from = dayISO(bars.d[result.start]);
  const to = dayISO(bars.d[result.end - 1]);

  return (
    <div className="space-y-4">
      <Panel title="Summary" bodyClassName="space-y-3 p-4">
        <p className="text-base leading-7 text-ink">
          From {from} to {to} the rules opened {stats.trades} {stats.trades === 1 ? 'trade' : 'trades'} on {label} and turned {money(initial)} into {money(final)}, a compound annual return of{' '}
          {pct(stats.cagr)} against {pct(stats.buyHoldCagr)} for simply buying and holding. The deepest fall from a previous high was {pct(stats.maxDrawdown)} (buy and hold: {pct(stats.buyHoldMaxDrawdown)}),
          and the strategy held a position {pct(stats.exposure, 0)} of the time.
        </p>
        <ol className="space-y-2">
          {findings.map((f) => (
            <li key={f.title}>
              <Notice tone={f.tone} title={f.title}>
                {f.text}
              </Notice>
            </li>
          ))}
        </ol>
      </Panel>

      <section aria-label="Key figures" className="overflow-hidden rounded-lg border border-line bg-line">
        <div className="grid grid-cols-2 gap-px md:grid-cols-4">
          <Kpi
            label="Net return"
            value={signedPct(stats.totalReturn, 0)}
            sub={`${stats.totalReturn >= stats.buyHoldReturn ? 'Ahead of' : 'Behind'} buy and hold at ${signedPct(stats.buyHoldReturn, 0)}`}
            tone={stats.totalReturn >= stats.buyHoldReturn ? 'good' : 'bad'}
          />
          <Kpi
            label="CAGR"
            value={pct(stats.cagr)}
            sub={`${stats.cagr >= stats.buyHoldCagr ? 'Ahead of' : 'Behind'} buy and hold at ${pct(stats.buyHoldCagr)}`}
            tone={stats.cagr >= stats.buyHoldCagr ? 'good' : 'bad'}
            hint="Compound annual growth rate: the constant yearly return that would produce the same end result."
          />
          <Kpi
            label="Max drawdown"
            value={pct(stats.maxDrawdown)}
            sub={`${stats.maxDrawdown >= stats.buyHoldMaxDrawdown ? 'Shallower' : 'Deeper'} than buy and hold at ${pct(stats.buyHoldMaxDrawdown)}`}
            tone={stats.maxDrawdown >= stats.buyHoldMaxDrawdown ? 'good' : 'bad'}
            hint="The largest fall from a previous equity high to a later low."
          />
          <Kpi label="Sharpe" value={num(stats.sharpe)} sub={`Sortino ${num(stats.sortino)}`} hint="Annualized return divided by annualized volatility of daily returns, with no risk-free rate. Sortino only counts downside volatility." />
          <Kpi label="Win rate" value={pct(stats.winRate, 0)} sub={`of ${stats.trades} trades`} />
          <Kpi label="Profit factor" value={num(stats.profitFactor)} sub="gross profit over gross loss" hint="Gross profit divided by gross loss. Above 1 means winners outweigh losers; 1.5 or more is solid." />
          <Kpi label="Expectancy" value={signedPct(stats.expectancy, 2)} sub="average return per trade" />
          <Kpi label="Exposure" value={pct(stats.exposure, 0)} sub={`${num(stats.avgBars, 0)} bars held on average`} hint="Share of bars with an open position. Lower exposure leaves capital free for other uses." />
        </div>
      </section>

      <PlaceboTest bars={bars} result={result} strategy={strategy} placebo={placebo} showVerdict={false} vsHold={vsHold} />

      <Panel title="Equity curve" subtitle={`${money(initial)} starting capital, compared with buying and holding ${label} over the same dates.`}>
        <EquityChart bars={bars} result={result} initial={initial} theme={theme} />
      </Panel>

      <ReliabilityPanel stats={stats} result={result} days={bars.d} interval={bars.interval} />

      <Panel title="All statistics" subtitle="Each figure with a short note on how far to trust it." bodyClassName="">
        <div className="scroll-thin overflow-x-auto" tabIndex={0} role="region" aria-label="All statistics table, scrollable">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="sr-only">Every statistic of this backtest with a note on its reliability</caption>
            <thead className="bg-surface-2 text-left text-ink-2">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Statistic
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Value
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  How reliable it is
                </th>
              </tr>
            </thead>
            <tbody>
              {statisticsRows(stats, final, bars.interval).map((r) => (
                <tr key={r.name} className="border-t border-line align-top">
                  <th scope="row" className="px-4 py-2 text-left font-normal text-ink-2">
                    {r.name}
                  </th>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-ink">{r.value}</td>
                  <td className="px-4 py-2 text-ink-2">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

type SortKey = 'entry' | 'ret' | 'bars' | 'mae' | 'mfe';

const REASON: Record<Trade['reason'], string> = {
  signal: 'Exit rule',
  stop: 'Stop loss',
  target: 'Take profit',
  trailing: 'Trailing stop',
  time: 'Time limit',
  end: 'End of data',
  ruin: 'Equity wiped out',
};

export function TradesTable({ bars, result }: { bars: SymbolBars; result: BacktestResult }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'entry', dir: -1 });
  const rows = useMemo(() => {
    const val = (t: Trade) => ({ entry: t.entryIndex, ret: t.returnPct, bars: t.bars, mae: t.mae, mfe: t.mfe })[sort.key];
    return [...result.trades].sort((a, b) => (val(a) - val(b)) * sort.dir);
  }, [result, sort]);

  const exportCsv = () => {
    const head = 'side,entry_date,entry_price,exit_date,exit_price,return_pct,pnl,bars,exit_reason,mae_pct,mfe_pct';
    const body = result.trades.map((t) =>
      [t.side, barTime(bars.d[t.entryIndex], bars.interval), t.entryPrice.toFixed(4), barTime(bars.d[t.exitIndex], bars.interval), t.exitPrice.toFixed(4), (t.returnPct * 100).toFixed(3), t.pnl.toFixed(2), t.bars, t.reason, (t.mae * 100).toFixed(2), (t.mfe * 100).toFixed(2)].join(','),
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head, ...body].join('\n')], { type: 'text/csv' }));
    a.download = `${bars.symbol}-trades.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const H = ({ k, children, right = true }: { k?: SortKey; children: string; right?: boolean }) => {
    const active = k && sort.key === k;
    return (
      <th scope="col" aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined} className={`px-3 py-2 font-medium ${right ? 'text-right' : 'text-left'}`}>
        {k ? (
          <button
            type="button"
            className={`-mx-1 inline-flex min-h-6 items-center gap-1 rounded-sm px-1 hover:text-ink ${active ? 'text-ink' : ''}`}
            onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : -1 }))}
          >
            {children}
            {active ? sort.dir === 1 ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" /> : <ArrowUpDown size={12} aria-hidden="true" className="text-ink-3" />}
          </button>
        ) : (
          children
        )}
      </th>
    );
  };

  return (
    <Panel
      title={`${result.trades.length} ${result.trades.length === 1 ? 'trade' : 'trades'}`}
      subtitle="MAE and MFE are the worst and best unrealized move while each trade was open. Select a column heading to sort."
      right={
        <Button size="sm" onClick={exportCsv} disabled={!result.trades.length} title={result.trades.length ? undefined : 'There are no trades to export'}>
          <Download size={14} aria-hidden="true" /> Export CSV
        </Button>
      }
      bodyClassName=""
    >
      <div className="scroll-thin max-h-[640px] overflow-auto" tabIndex={0} role="region" aria-label="Trades table, scrollable">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="sr-only">Every trade the strategy made, with entry and exit dates and prices, return, holding period, excursions and exit reason</caption>
          <thead className="sticky top-0 z-10 bg-surface-2 text-ink-2">
            <tr>
              <H k="entry" right={false}>
                Entry
              </H>
              <H>Entry price</H>
              <H right={false}>Exit</H>
              <H>Exit price</H>
              <H k="ret">Return</H>
              <H k="bars">Bars</H>
              <H k="mae">MAE</H>
              <H k="mfe">MFE</H>
              <H>Reason</H>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.entryIndex} className="border-t border-line font-mono">
                <td className="whitespace-nowrap px-3 py-1.5">{barTime(bars.d[t.entryIndex], bars.interval)}</td>
                <td className="px-3 py-1.5 text-right">{t.entryPrice.toFixed(2)}</td>
                <td className="whitespace-nowrap px-3 py-1.5">{barTime(bars.d[t.exitIndex], bars.interval)}</td>
                <td className="px-3 py-1.5 text-right">{t.exitPrice.toFixed(2)}</td>
                <td className={`px-3 py-1.5 text-right ${t.returnPct >= 0 ? 'text-good' : 'text-bad'}`}>
                  <span aria-hidden="true">{t.returnPct >= 0 ? '▲' : '▼'}</span> {signedPct(t.returnPct, 2)}
                </td>
                <td className="px-3 py-1.5 text-right">{t.bars}</td>
                <td className="px-3 py-1.5 text-right text-ink-2">{pct(t.mae)}</td>
                <td className="px-3 py-1.5 text-right text-ink-2">{pct(t.mfe)}</td>
                <td className="px-3 py-1.5 text-right font-sans text-ink-2">{REASON[t.reason] ?? t.reason}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="px-3 py-10 text-center font-sans text-ink-2">
                  No trades. The entry rules never triggered in this period, so try a wider date range or looser conditions.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
