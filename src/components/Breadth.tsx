import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BreadthCombined, BreadthRow } from '../core/breadth';
import { breadthCounts } from '../core/breadth';
import type { Strategy } from '../core/strategy';
import { barTime, unitOf, type Interval } from '../core/timeframe';
import { BASKETS, MAX_BASKET, parseSymbolList } from '../lib/baskets';
import { LoadError, loadBars } from '../lib/data';
import { num, pct, signedPct } from '../lib/format';
import type { BreadthReply, BreadthRequest } from '../workers/breadth.worker';
import summary from '../validation/results/summary.json';
import { MIN_TRADES_TO_JUDGE, PLACEBO_RUNS } from './PlaceboTest';
import { VALIDATION_URL } from './Reliability';
import { Block, Button, Field, Notice, Progress, TableCaption, ScrollTable, selectCls, inputCls } from './ui';

/** Symbols loaded at once. Bundled ones come from this site; the rest are one request each to Yahoo. */
const PARALLEL = 4;
const P = (x: number) => `${Math.round(x * 100)}%`;
const measured = (summary as { breadth?: { combined: { rate: number; n: number }; basketSize: number } }).breadth;

type Status = { symbol: string; state: 'waiting' | 'loading' | 'done' | 'failed'; row?: BreadthRow; error?: string };

interface Run {
  key: string;
  label: string;
  statuses: Status[];
  combined: BreadthCombined | null | undefined;
  running: boolean;
}

export function Breadth({
  strategy,
  interval,
  startYear,
  endYear,
  onOpen,
}: {
  strategy: Strategy;
  interval: Interval;
  startYear: number | null;
  endYear: number | null;
  /** Open one symbol in the main view. */
  onOpen: (symbol: string) => void;
}) {
  const ids = { basket: useId(), list: useId(), listHint: useId(), progress: useId() };
  const [basketKey, setBasketKey] = useState(BASKETS[0].key);
  const [listText, setListText] = useState('SPY, QQQ, IWM, DIA, EFA, EEM');
  const [run, setRun] = useState<Run | null>(null);
  const worker = useRef<Worker | null>(null);
  const job = useRef(0);

  useEffect(() => () => worker.current?.terminate(), []);

  const basket = BASKETS.find((b) => b.key === basketKey);
  const typed = useMemo(() => parseSymbolList(listText), [listText]);
  const symbols = basket ? basket.symbols : typed.symbols.slice(0, MAX_BASKET);
  const runKey = JSON.stringify({ strategy: { ...strategy, name: '' }, interval, startYear, endYear });
  const unit = unitOf(interval);

  const stop = () => {
    job.current++;
    setRun((r) => (r ? { ...r, running: false, statuses: r.statuses.map((s) => (s.state === 'waiting' || s.state === 'loading' ? { ...s, state: 'failed', error: 'Stopped before it ran.' } : s)) } : r));
  };

  const start = () => {
    if (!symbols.length) return;
    const id = ++job.current;
    worker.current ??= new Worker(new URL('../workers/breadth.worker.ts', import.meta.url), { type: 'module' });
    const w = worker.current;
    const send = (m: BreadthRequest) => w.postMessage(m);
    const statuses: Status[] = symbols.map((s) => ({ symbol: s, state: 'waiting' }));
    setRun({ key: runKey, label: basket?.label ?? 'Your list', statuses, combined: undefined, running: true });
    const update = (symbol: string, patch: Partial<Status>) =>
      setRun((r) => (r && job.current === id ? { ...r, statuses: r.statuses.map((s) => (s.symbol === symbol ? { ...s, ...patch } : s)) } : r));
    let pending = symbols.length;
    const finishOne = () => {
      if (--pending === 0) send({ type: 'finish', job: id });
    };
    w.onmessage = (e: MessageEvent<BreadthReply>) => {
      const m = e.data;
      if (m.job !== id || job.current !== id) return;
      if (m.type === 'row') {
        update(m.symbol, m.part ? { state: 'done', row: m.part.row } : { state: 'failed', error: `The chosen years hold fewer than 30 ${unit.many} of prices.` });
        finishOne();
      } else if (m.type === 'error') {
        if (m.symbol) update(m.symbol, { state: 'failed', error: m.message });
        finishOne();
      } else if (m.type === 'combined') setRun((r) => (r && job.current === id ? { ...r, combined: m.combined, running: false } : r));
    };
    send({ type: 'start', job: id, strategy, options: { runs: PLACEBO_RUNS, seed: 42, startYear, endYear } });

    const queue = [...symbols];
    const next = async (): Promise<void> => {
      const sym = queue.shift();
      if (!sym || job.current !== id) return;
      update(sym, { state: 'loading' });
      try {
        const b = await loadBars(sym, interval);
        if (job.current !== id) return;
        update(sym, { state: 'loading' });
        send({ type: 'symbol', job: id, symbol: sym, name: b.name, bars: { d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, interval: b.interval } });
      } catch (err) {
        if (job.current !== id) return;
        update(sym, { state: 'failed', error: err instanceof LoadError ? err.message : `Could not load ${sym}.` });
        finishOne();
      }
      return next();
    };
    for (let i = 0; i < PARALLEL; i++) void next();
  };

  const rows = run?.statuses.filter((s) => s.row).map((s) => s.row!) ?? [];
  const failed = run?.statuses.filter((s) => s.state === 'failed') ?? [];
  const done = run ? run.statuses.filter((s) => s.state === 'done' || s.state === 'failed').length : 0;
  const counts = breadthCounts(rows);
  const stale = run && !run.running && run.key !== runKey;

  return (
    <div className="space-y-12 pt-10">
      <Block
        headingLevel={2}
        rule={false}
        title="Does it work across markets?"
        subtitle="The same rule, bar size and years on every market in a basket, each with its own placebo test, and one combined test for the basket. An edge that shows up on one ticker and nowhere else is more likely luck than a real effect."
      >
        <div className="grid max-w-[46rem] gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <Field label="Basket" htmlFor={ids.basket}>
            <select id={ids.basket} className={selectCls} value={basketKey} onChange={(e) => setBasketKey(e.target.value)}>
              {BASKETS.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.label}
                </option>
              ))}
              <option value="custom">My own list of tickers</option>
            </select>
          </Field>
          {run?.running ? (
            <Button onClick={stop}>Stop</Button>
          ) : (
            <Button variant="primary" onClick={start} disabled={!symbols.length}>
              Run on {symbols.length} {symbols.length === 1 ? 'market' : 'markets'}
            </Button>
          )}
        </div>
        {basket ? (
          <p className="mt-4 max-w-[46rem] text-sm text-ink-3">
            {basket.note} <span className="font-mono text-ink-2">{basket.symbols.join(' ')}</span>
          </p>
        ) : (
          <div className="mt-4 max-w-[46rem]">
            <Field label="Tickers" htmlFor={ids.list}>
              <textarea
                id={ids.list}
                className={`${inputCls} min-h-20 font-mono uppercase`}
                value={listText}
                onChange={(e) => setListText(e.target.value)}
                spellCheck={false}
                aria-describedby={ids.listHint}
              />
            </Field>
            <p id={ids.listHint} className="mt-2 text-sm text-ink-3">
              Separate tickers with commas, spaces or new lines, up to {MAX_BASKET}. Any Yahoo Finance symbol works.
              {typed.symbols.length > MAX_BASKET && ` Only the first ${MAX_BASKET} of the ${typed.symbols.length} will run.`}
              {typed.rejected.length > 0 && ` Skipped because they cannot be tickers: ${typed.rejected.join(', ')}.`}
            </p>
          </div>
        )}
        <p className="mt-2 max-w-[46rem] text-sm text-ink-3">
          {interval === '1h'
            ? 'Hourly bars come live from Yahoo for each market, so a large basket takes a little while.'
            : 'Bundled tickers load at once; the others come live from Yahoo Finance, a few at a time.'}{' '}
          The tests run in the background, so the page stays responsive.
        </p>
      </Block>

      {run && (
        <>
          <div aria-live="polite" className="text-sm text-ink-3">
            {run.running ? (
              <div className="flex max-w-[46rem] items-center gap-4">
                <span className="whitespace-nowrap">
                  Tested {done} of {run.statuses.length} markets
                </span>
                <Progress value={done / run.statuses.length} label="Markets tested" />
              </div>
            ) : (
              <span>
                Finished {run.label.toLowerCase().startsWith('your') ? 'your list' : `the basket “${run.label}”`}: {rows.length} of {run.statuses.length} markets tested.
              </span>
            )}
          </div>
          {stale && (
            <Notice tone="info" title="The rule or the years changed since this run">
              These results are for the earlier settings. Press Run again to test the current ones.
            </Notice>
          )}
          {!run.running && run.combined !== undefined && <Verdict rows={rows} combined={run.combined} counts={counts} />}
          <BreadthTable rows={rows} failed={failed} interval={interval} onOpen={onOpen} running={run.running} />
        </>
      )}
    </div>
  );
}

function Verdict({ rows, combined, counts }: { rows: BreadthRow[]; combined: BreadthCombined | null; counts: ReturnType<typeof breadthCounts> }) {
  if (!combined || counts.traded === 0)
    return (
      <Notice tone="warn" title="Nothing to judge">
        The rule did not trade on any market in the basket over the chosen years.
      </Notice>
    );
  const judged = rows.filter((r) => r.trades >= MIN_TRADES_TO_JUDGE).length;
  const pass = combined.pValue < 0.05;
  const narrow = pass && combined.withoutBest != null && combined.withoutBest.pValue >= 0.05;
  const tone = !pass ? 'bad' : narrow || combined.n < 3 ? 'warn' : 'good';
  const title = !pass ? 'Across the basket, no better than random entries' : narrow ? 'The edge rests on one market' : combined.n < 3 ? 'Better than random, on very few markets' : 'Better than random entries across the basket';
  const growth = (x: number) => signedPct(Math.expm1(x), 1);
  return (
    <Notice tone={tone} title={title}>
      The rule traded on {counts.traded} of {counts.symbols} markets. They made money on {counts.profitable}, beat holding the market on {counts.beatHold}, and passed their own placebo test at p &lt; 0.05 on{' '}
      {counts.passPlacebo}, where about {num(counts.expectedByChance, 1)} would pass by chance alone. Taken together, the average market grew by {growth(combined.observed)} through the rule’s trades,
      against {growth(combined.nullMedian)} for the typical set of random entries, and random entries matched or beat that in a share of runs that gives p = {num(combined.pValue, 3)}.
      {combined.withoutBest &&
        ` Without ${combined.withoutBest.symbol}, the market where the rule did best against their own placebos, the combined test gives p = ${num(combined.withoutBest.pValue, 3)}${narrow ? ', so the result depends on that one market' : ''}.`}
      {judged < counts.traded && ` ${counts.traded - judged} ${counts.traded - judged === 1 ? 'market has' : 'markets have'} fewer than ${MIN_TRADES_TO_JUDGE} trades, too few to judge alone, but they still count in the combined test.`}{' '}
      {measured && (
        <>
          On baskets of {measured.basketSize} markets where the rules had no edge, this combined test fired on {P(measured.combined.rate)} at p &lt; 0.05.{' '}
          <a className="link" href={`${VALIDATION_URL}#breadth`}>
            See the validation
          </a>
          .
        </>
      )}
    </Notice>
  );
}

function BreadthTable({ rows, failed, interval, onOpen, running }: { rows: BreadthRow[]; failed: Status[]; interval: Interval; onOpen: (s: string) => void; running: boolean }) {
  const sorted = [...rows].sort((a, b) => (a.placeboP ?? 2) - (b.placeboP ?? 2) || a.symbol.localeCompare(b.symbol));
  const verdict = (r: BreadthRow) =>
    r.trades === 0 ? 'No trades' : r.trades < MIN_TRADES_TO_JUDGE ? 'Too few trades' : r.placeboP != null && r.placeboP < 0.05 ? 'Beat random entries' : 'No better than random';
  return (
    <Block title="Market by market" headingLevel={2}>
      <ScrollTable n={5} label="Table 5, breadth results, scrollable" caption={<>Sorted by the placebo test, most convincing first. {running ? 'Rows appear as each market finishes.' : 'Select a ticker to open it in the backtester.'}</>}>
        <table className="table-rule dense min-w-[880px] whitespace-nowrap text-sm">
          <TableCaption n={5} sr>Sorted by the placebo test, most convincing first. {running ? 'Rows appear as each market finishes.' : 'Select a ticker to open it in the backtester.'}</TableCaption>
          <thead>
            <tr>
              {['Market', 'Years', 'Trades', 'Return', 'Buy and hold', 'Sharpe', 'Deepest fall', 'Beat placebos', 'Placebo p', 'Verdict'].map((h, i) => (
                <th key={h} scope="col" className={i === 0 || i === 1 || i === 9 ? 'text-left' : 'text-right'}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.symbol}>
                <th scope="row" className="text-left font-normal">
                  <button type="button" className="link min-h-6 font-mono" onClick={() => onOpen(r.symbol)} title={`Open ${r.symbol} in the backtester`}>
                    {r.symbol}
                  </button>
                  <span className="sr-only">, {r.name}</span>
                </th>
                <td className="font-mono text-ink-2">
                  {barTime(r.from, interval).slice(0, 4)}–{barTime(r.to, interval).slice(0, 4)}
                </td>
                <td className="text-right font-mono text-ink">{r.trades}</td>
                <td className={`text-right font-mono ${r.totalReturn >= 0 ? 'text-ink' : 'text-ink-2'}`}>{signedPct(r.totalReturn, 0)}</td>
                <td className="text-right font-mono text-ink-2">{signedPct(r.buyHoldReturn, 0)}</td>
                <td className="text-right font-mono text-ink">{num(r.sharpe)}</td>
                <td className="text-right font-mono text-ink-2">{pct(r.maxDrawdown, 0)}</td>
                <td className="text-right font-mono text-ink">
                  {r.beat == null ? (
                    '—'
                  ) : (
                    <>
                      {/* A fixed track and a fixed-width figure, so every bar starts at the same x and the number keeps the row's baseline. */}
                      <span className="relative mr-3 inline-block h-0.5 w-14 bg-rule-2 align-middle" aria-hidden="true">
                        <span className="absolute -top-px left-0 h-1 bg-strat" style={{ width: `${Math.round(r.beat * 100)}%` }} />
                      </span>
                      <span className="inline-block w-[4ch] text-right">{pct(r.beat, 0)}</span>
                    </>
                  )}
                </td>
                <td className="text-right font-mono text-ink">{r.placeboP == null ? '—' : num(r.placeboP, 3)}</td>
                <td className={r.placeboP != null && r.placeboP < 0.05 && r.trades >= MIN_TRADES_TO_JUDGE ? "font-medium text-ink" : "text-ink-3"}>{verdict(r)}</td>
              </tr>
            ))}
            {failed.map((f) => (
              <tr key={f.symbol}>
                <th scope="row" className="text-left font-mono font-normal text-ink">
                  {f.symbol}
                </th>
                <td colSpan={9} className="whitespace-normal text-ink-2">
                  Not tested. {f.error}
                </td>
              </tr>
            ))}
            {!sorted.length && !failed.length && (
              <tr>
                <td colSpan={10} className="py-8 text-center text-ink-3">
                  Loading the first markets…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </ScrollTable>
    </Block>
  );
}
