import { useMemo, useState } from 'react';
import { ArrowDownUp, FlaskConical } from 'lucide-react';
import type { BacktestResult, Trade } from '../core/engine';
import type { Stats } from '../core/metrics';
import type { SymbolBars } from '../lib/data';
import { dayISO, money, num, pct, signedPct } from '../lib/format';
import { Card, Kpi, Legend } from './ui';
import { EquityChart } from './Charts';
import { PlaceboTest } from './PlaceboTest';
import type { Strategy } from '../core/strategy';

export function Results({ bars, result, stats, initial, strategy }: { bars: SymbolBars; result: BacktestResult; stats: Stats; initial: number; strategy: Strategy }) {
  const beat = stats.cagr >= stats.buyHoldCagr;
  const significant = stats.pValue < 0.05 && stats.trades >= 20;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-8">
        <Kpi label="Net return" value={signedPct(stats.totalReturn, 0)} sub={`B&H ${signedPct(stats.buyHoldReturn, 0)}`} tone={stats.totalReturn >= stats.buyHoldReturn ? 'good' : 'bad'} />
        <Kpi label="CAGR" value={pct(stats.cagr)} sub={`B&H ${pct(stats.buyHoldCagr)}`} tone={beat ? 'good' : 'bad'} />
        <Kpi label="Max drawdown" value={pct(stats.maxDrawdown)} sub={`B&H ${pct(stats.buyHoldMaxDrawdown)}`} tone={stats.maxDrawdown >= stats.buyHoldMaxDrawdown ? 'good' : 'bad'} />
        <Kpi label="Sharpe" value={num(stats.sharpe)} sub={`Sortino ${num(stats.sortino)}`} />
        <Kpi label="Win rate" value={pct(stats.winRate, 0)} sub={`${stats.trades} trades`} />
        <Kpi label="Profit factor" value={num(stats.profitFactor)} hint="Gross profit ÷ gross loss. Above 1.5 is solid." />
        <Kpi label="Expectancy" value={signedPct(stats.expectancy, 2)} sub="avg return / trade" tone={stats.expectancy > 0 ? 'good' : 'bad'} />
        <Kpi label="Exposure" value={pct(stats.exposure, 0)} sub={`avg ${num(stats.avgBars, 0)} bars held`} hint="Share of time in the market. Lower exposure means capital is free for other uses." />
      </div>

      <div className={`flex items-start gap-2 rounded-xl border p-3 text-xs ${significant ? 'border-good/40 bg-good/5' : 'border-s4/40 bg-s4/5'}`}>
        <FlaskConical size={14} className={`mt-0.5 shrink-0 ${significant ? 'text-good' : 'text-s4'}`} />
        <p className="text-ink-2">
          <b className="text-ink">Edge check:</b>{' '}
          {stats.trades < 20
            ? `Only ${stats.trades} trades. That's too few to tell skill from luck. Test a longer period or more symbols.`
            : significant
              ? `Mean trade return is statistically positive (p = ${num(stats.pValue, 3)}). That's encouraging, but test it out-of-sample in the Optimize tab before trusting it.`
              : `Mean trade return isn't statistically distinguishable from zero (p = ${num(stats.pValue, 2)}). The results may be noise.`}
        </p>
      </div>

      <PlaceboTest bars={bars} result={result} strategy={strategy} />

      <Card title="Equity curve" subtitle={`${money(initial)} starting capital · drawdown % in the lower pane`} right={<Legend items={[{ color: '#338ced', label: 'Strategy' }, { color: '#e76624', label: 'Buy & hold' }]} />}>
        <EquityChart bars={bars} result={result} initial={initial} />
      </Card>

      <Card title="Detailed statistics">
        <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
          {(
            [
              ['Final equity', money(result.equity[result.equity.length - 1])],
              ['Total return', signedPct(stats.totalReturn)],
              ['CAGR', pct(stats.cagr, 2)],
              ['Volatility', pct(stats.volatility)],
              ['Sharpe ratio', num(stats.sharpe)],
              ['Sortino ratio', num(stats.sortino)],
              ['Calmar ratio', num(stats.calmar)],
              ['Max drawdown', pct(stats.maxDrawdown)],
              ['Trades', String(stats.trades)],
              ['Win rate', pct(stats.winRate)],
              ['Avg win', signedPct(stats.avgWin, 2)],
              ['Avg loss', signedPct(stats.avgLoss, 2)],
              ['Payoff ratio', num(stats.payoff)],
              ['Profit factor', num(stats.profitFactor)],
              ['Best trade', signedPct(stats.bestTrade)],
              ['Worst trade', signedPct(stats.worstTrade)],
              ['Max losing streak', String(stats.maxConsecLosses)],
              ['Avg bars held', num(stats.avgBars, 1)],
              ['Time in market', pct(stats.exposure)],
              ['Buy & hold CAGR', pct(stats.buyHoldCagr, 2)],
              ['Buy & hold max DD', pct(stats.buyHoldMaxDrawdown)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex justify-between border-b border-line/50 py-1.5 text-sm">
              <span className="text-ink-2">{k}</span>
              <span className="font-mono">{v}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

type SortKey = 'entry' | 'ret' | 'bars' | 'mae' | 'mfe';

export function TradesTable({ bars, result }: { bars: SymbolBars; result: BacktestResult }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'entry', dir: -1 });
  const rows = useMemo(() => {
    const val = (t: Trade) => ({ entry: t.entryIndex, ret: t.returnPct, bars: t.bars, mae: t.mae, mfe: t.mfe })[sort.key];
    return [...result.trades].sort((a, b) => (val(a) - val(b)) * sort.dir);
  }, [result, sort]);

  const exportCsv = () => {
    const head = 'side,entry_date,entry_price,exit_date,exit_price,return_pct,pnl,bars,exit_reason,mae_pct,mfe_pct';
    const body = result.trades.map((t) =>
      [t.side, dayISO(bars.d[t.entryIndex]), t.entryPrice.toFixed(4), dayISO(bars.d[t.exitIndex]), t.exitPrice.toFixed(4), (t.returnPct * 100).toFixed(3), t.pnl.toFixed(2), t.bars, t.reason, (t.mae * 100).toFixed(2), (t.mfe * 100).toFixed(2)].join(','),
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head, ...body].join('\n')], { type: 'text/csv' }));
    a.download = `${bars.symbol}-trades.csv`;
    a.click();
  };

  const H = ({ k, children, right = true }: { k?: SortKey; children: string; right?: boolean }) => (
    <th className={`px-2 py-2 font-medium ${right ? 'text-right' : 'text-left'}`}>
      {k ? (
        <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : -1 }))}>
          {children} <ArrowDownUp size={10} className={sort.key === k ? 'text-s1' : ''} />
        </button>
      ) : (
        children
      )}
    </th>
  );

  return (
    <Card
      title={`${result.trades.length} trades`}
      subtitle="MAE/MFE: worst and best unrealized move during the trade"
      right={
        <button onClick={exportCsv} className="rounded-lg border border-line px-2 py-1 text-xs text-ink-2 hover:text-ink">
          Export CSV
        </button>
      }
    >
      <div className="max-h-[640px] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-panel">
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-ink-2">
              <H k="entry" right={false}>
                Entry
              </H>
              <H>Entry px</H>
              <H right={false}>Exit</H>
              <H>Exit px</H>
              <H k="ret">Return</H>
              <H k="bars">Bars</H>
              <H k="mae">MAE</H>
              <H k="mfe">MFE</H>
              <H>Reason</H>
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => (
              <tr key={i} className="border-b border-line/40 font-mono text-xs last:border-0">
                <td className="px-2 py-1.5">{dayISO(bars.d[t.entryIndex])}</td>
                <td className="px-2 py-1.5 text-right">{t.entryPrice.toFixed(2)}</td>
                <td className="px-2 py-1.5">{dayISO(bars.d[t.exitIndex])}</td>
                <td className="px-2 py-1.5 text-right">{t.exitPrice.toFixed(2)}</td>
                <td className={`px-2 py-1.5 text-right ${t.returnPct >= 0 ? 'text-[#00a888]' : 'text-[#eb6263]'}`}>
                  {t.returnPct >= 0 ? '▲' : '▼'} {signedPct(t.returnPct, 2)}
                </td>
                <td className="px-2 py-1.5 text-right">{t.bars}</td>
                <td className="px-2 py-1.5 text-right text-ink-2">{pct(t.mae)}</td>
                <td className="px-2 py-1.5 text-right text-ink-2">{pct(t.mfe)}</td>
                <td className="px-2 py-1.5 text-right font-sans text-ink-2">{t.reason}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="py-8 text-center font-sans text-ink-3">
                  No trades. Your entry conditions never triggered in this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
