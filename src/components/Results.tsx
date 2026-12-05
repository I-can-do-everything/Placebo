import { useMemo, useState } from 'react';
import type { BacktestResult, Trade } from '../core/engine';
import type { Stats } from '../core/metrics';
import type { SymbolBars } from '../lib/data';
import type { Theme } from '../lib/theme';
import { money, num, pct, signedPct } from '../lib/format';
import { barTime, unitOf } from '../core/timeframe';
import { Block, Button, Figure, Notice, ScrollTable, TableCaption } from './ui';
import { EquityChart } from './Charts';
import { ReliabilityPanel, statisticsRows } from './Reliability';
import { MIN_TRADES_TO_JUDGE, tooFewTrades, type Verdict } from './PlaceboTest';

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

/** The Statistics tab: the growth of $1 against buy and hold, the ranges, then every statistic. */
export function StatisticsView({ bars, result, stats, initial, theme, label }: { bars: SymbolBars; result: BacktestResult; stats: Stats; initial: number; theme: Theme; label: string }) {
  const finding = significance(stats, label, bars.interval);
  const final = result.equity[result.equity.length - 1];
  const rows = statisticsRows(stats, final, bars.interval);
  return (
    <div className="space-y-16 pt-10">
      <Notice tone={finding.tone} title={finding.title}>
        {finding.text}
      </Notice>
      <Figure title={`Growth of ${money(initial)}, the rule against buying and holding ${label}`} headingLevel={2}>
        <EquityChart bars={bars} result={result} initial={initial} theme={theme} />
      </Figure>
      <ReliabilityPanel stats={stats} result={result} days={bars.d} interval={bars.interval} />
      <Block title="Every statistic" subtitle="Each figure with a short note on how far to trust it.">
        <ScrollTable n={2} label="Table 2, every statistic, scrollable" caption={<>All {rows.length} statistics of this backtest.</>}>
          <table className="table-rule min-w-[560px]">
            <TableCaption n={2} sr>All {rows.length} statistics of this backtest.</TableCaption>
            <thead>
              <tr>
                <th scope="col">Statistic</th>
                <th scope="col" className="text-right">
                  Value
                </th>
                <th scope="col">How reliable it is</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <th scope="row" className="text-left font-normal text-ink-2">
                    {r.name}
                  </th>
                  <td className="whitespace-nowrap text-right font-mono text-ink">{r.value}</td>
                  <td className="text-sm text-ink-2">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </Block>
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
      <th scope="col" aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined} className={right ? 'text-right' : 'text-left'}>
        {k ? (
          <button
            type="button"
            className={`inline-flex min-h-6 items-center gap-1.5 hover:text-ink ${active ? 'text-ink' : ''}`}
            onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : -1 }))}
          >
            {children}
            <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden="true" className={active ? 'text-ink' : 'text-ink-3'}>
              <path d="M1 3.5L4 1l3 2.5" fill="none" stroke="currentColor" strokeWidth="1.2" opacity={active && sort.dir === -1 ? 0.3 : 1} />
              <path d="M1 6.5L4 9l3-2.5" fill="none" stroke="currentColor" strokeWidth="1.2" opacity={active && sort.dir === 1 ? 0.3 : 1} />
            </svg>
          </button>
        ) : (
          children
        )}
      </th>
    );
  };

  const n = result.trades.length;
  return (
    <Block
      headingLevel={2}
      rule={false}
      title={`${n.toLocaleString()} ${n === 1 ? 'trade' : 'trades'}`}
      subtitle="MAE and MFE are the worst and best move against the entry while each trade was open. Select a column heading to sort."
      right={
        <Button onClick={exportCsv} disabled={!n} title={n ? undefined : 'There are no trades to export'}>
          Export as CSV
        </Button>
      }
      className="pt-10"
    >
      <div className="scroll-thin max-h-[720px] overflow-auto" tabIndex={0} role="region" aria-label="Trades table, scrollable">
        <table className="table-rule dense min-w-[760px] text-sm">
          <caption className="sr-only">Every trade the rule made, with entry and exit dates and prices, return, holding period, excursions and exit reason</caption>
          <thead className="sticky top-0 z-10 bg-paper">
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
          <tbody className="font-mono">
            {rows.map((t) => (
              <tr key={t.entryIndex}>
                <td className="whitespace-nowrap text-ink">{barTime(bars.d[t.entryIndex], bars.interval)}</td>
                <td className="text-right text-ink-2">{t.entryPrice.toFixed(2)}</td>
                <td className="whitespace-nowrap text-ink">{barTime(bars.d[t.exitIndex], bars.interval)}</td>
                <td className="text-right text-ink-2">{t.exitPrice.toFixed(2)}</td>
                <td className={`whitespace-nowrap text-right ${t.returnPct >= 0 ? 'text-ink' : 'text-ink-2'}`}>{signedPct(t.returnPct, 2)}</td>
                <td className="text-right text-ink-2">{t.bars}</td>
                <td className="text-right text-ink-2">{pct(t.mae)}</td>
                <td className="text-right text-ink-2">{pct(t.mfe)}</td>
                <td className="text-right font-sans text-ink-2">{REASON[t.reason] ?? t.reason}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="py-10 text-center font-sans text-ink-2">
                  No trades. The entry conditions never held in this period, so try a wider range of years or looser conditions.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Block>
  );
}
