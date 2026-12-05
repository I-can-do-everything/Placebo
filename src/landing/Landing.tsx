import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Wordmark } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { SiteFooter, SOURCE_LINK } from '../components/Credits';
import { PlaceboFan } from '../components/Fan';
import { fanData } from '../components/Verdict';
import { Skeleton } from '../components/ui';
import { runBacktest } from '../core/engine';
import { placeboTest } from '../core/placebo';
import { TEMPLATES } from '../core/strategy';
import { loadBars } from '../lib/data';
import { num, pct, signedPct } from '../lib/format';
import { REPO_URL } from '../lib/author';
import { useMedia } from '../lib/useMedia';
import { BASKETS, MAX_BASKET } from '../lib/baskets';
import summary from '../validation/results/summary.json';
import sampleJson from './sample.json';
import { SAMPLE, type Sample } from './sample';
import { DotPlot, EquityPlate, HeatPlate, PricePlate, Timelines, TradeStrip } from './figures';

/*
 * The home page. Every number on it comes from src/landing/sample.json, which the app's own
 * engine computes from the bundled SPY prices (a test keeps the two in step). Figure 1 is drawn
 * from the same engine in the browser, because its 500 paths are too many to ship as data.
 */

const s = sampleJson as Sample;
const P = (x: number) => num(x, 3);
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];
const spell = (n: number) => WORDS[n] ?? n.toLocaleString('en-GB');
const lower = (n: number) => (n <= 20 ? spell(n).toLowerCase() : n.toLocaleString('en-GB'));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso: string) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const monthYear = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const firstYear = s.first.slice(0, 4);
const lastYear = s.last.slice(0, 4);
const template = TEMPLATES.find((t) => t.key === SAMPLE.template)!;
const STRATEGY = template.strategy;
const bundled = BASKETS.find((b) => b.key === 'bundled')?.symbols.length ?? 24;

/** The longest stretch without a trade: the rule waiting out the 2008 crash below its 200-day average. */
const gap = (() => {
  let best = { from: 0, to: 0 };
  for (let i = 1; i < s.trades.length; i++) {
    const end = s.trades[i - 1][0] + s.trades[i - 1][1];
    if (s.trades[i][0] - end > best.to - best.from) best = { from: end, to: s.trades[i][0] };
  }
  const at = (k: number) => s.dates[Math.min(s.dates.length - 1, Math.round(k / SAMPLE.every))];
  return { ...best, fromIso: at(best.from), toIso: at(best.to) };
})();

const wrap = 'mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-20';
const grid = 'grid grid-cols-1 md:grid-cols-12 md:gap-x-8';
const btn = 'inline-flex shrink-0 items-center justify-center rounded bg-brand font-semibold text-on-brand transition-colors duration-150 hover:bg-brand-hover';
const navLink = 'inline-flex min-h-10 items-center font-medium text-ink-2 transition-colors duration-150 hover:text-ink';
const h2 = 'text-3xl font-medium tracking-tight text-ink md:text-4xl';
const prose = 'text-lg text-ink-2 [&>p+p]:mt-4';

function FigHead({ title, children, level = 3, small = false }: { title: ReactNode; children?: ReactNode; level?: 2 | 3; small?: boolean }) {
  const H = `h${level}` as 'h3';
  return (
    <div className={`flex flex-col gap-1 border-t border-ink pt-4 md:flex-row md:items-baseline md:justify-between md:gap-6 ${small ? 'pb-6' : 'pb-6 md:pb-8'}`}>
      <H className={`font-semibold text-ink ${small ? 'text-base' : 'text-lg'}`}>{title}</H>
      {children && <div className="flex flex-wrap gap-x-6 gap-y-1 font-mono text-sm text-ink-2 [&_b]:font-medium [&_b]:text-ink">{children}</div>}
    </div>
  );
}

function Caption({ n, children, className = '' }: { n: number; children: ReactNode; className?: string }) {
  return (
    <figcaption className={`mt-4 max-w-[760px] text-sm text-ink-3 ${className}`}>
      <b className="font-semibold text-ink">Figure {n}. </b>
      {children}
    </figcaption>
  );
}

const KEY = { line: 'h-0.5 w-4 bg-ink', strat: 'h-0.5 w-4 bg-strat', sma: 'h-0.5 w-4 bg-dot', hold: 'h-0.5 w-4 bg-hold', shade: 'h-2.5 w-1.5 bg-strat opacity-55' } as const;

function Key({ items }: { items: { label: string; kind: keyof typeof KEY }[] }) {
  return (
    <ul className="-mt-2 mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2" aria-label="Legend">
      {items.map((it) => (
        <li key={it.label} className="inline-flex items-center gap-2">
          <span aria-hidden="true" className={`inline-block ${KEY[it.kind]}`} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/** Figure 1: the rule's growth of $1 through the grey cloud of its 500 placebo runs, computed here and now. */
function HeroFan() {
  const wide = useMedia('(min-width: 1024px)');
  const [data, setData] = useState<ReturnType<typeof fanData> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadBars(SAMPLE.symbol)
      .then((bars) => {
        if (!alive) return;
        const res = runBacktest(bars, STRATEGY, { initialCapital: SAMPLE.initial });
        const p = placeboTest(bars, res, STRATEGY, { runs: SAMPLE.runs, seed: SAMPLE.seed, record: { trades: 0 } });
        setData(p ? fanData(bars, res, p, SAMPLE.initial) : null);
        if (!p) setFailed(true);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  const H = wide ? 480 : 300;
  const noteAt = data ? Math.round((gap.from + gap.to) / 2) : 0;
  const label = `Growth of $1 for the rule and for ${SAMPLE.runs} placebo runs, ${firstYear} to ${lastYear}. The rule finished at ${signedPct(s.placebo.actual, 1)}, the median run at ${signedPct(s.placebo.median, 1)}, and ${s.placebo.atLeast} runs did at least as well as the rule.`;
  if (failed)
    return (
      <p className="max-w-[46rem] text-ink-2" style={{ minHeight: H }}>
        The figure could not be drawn because the SPY prices did not load. The numbers above still come from the same engine, and the app shows the same figure for any rule.
      </p>
    );
  if (!data)
    return (
      <div aria-busy="true" aria-label="Drawing Figure 1" style={{ height: H + 32 }}>
        <Skeleton className="h-full" />
      </div>
    );
  return (
    <PlaceboFan
      data={data}
      height={H}
      marginal={wide ? 'full' : 'none'}
      ariaLabel={label}
      tickYears={wide ? [2005, 2008, 2011, 2014, 2017, 2020, 2023, 2026] : [2005, 2010, 2015, 2020, 2025]}
      note={
        wide
          ? {
              at: noteAt,
              text: `The rule sits out ${monthYear(gap.fromIso)} to ${monthYear(gap.toIso)}, while ${s.symbol} is below its 200-day average. Placebo runs that land there fall with the market.`,
            }
          : undefined
      }
    />
  );
}

/** The rule as a sentence, with one value open to show what an underlined word does. */
function RuleSentence() {
  const v = 'whitespace-nowrap border-b-2 border-brand pb-0.5 font-medium';
  const n = 'font-mono text-[22px] tracking-[-0.01em] md:text-[36px]';
  const verb = 'block text-sm text-ink-3 md:inline-block md:w-24 md:text-sentence md:text-ink-3 mt-4 md:mt-0';
  return (
    <div className="relative mt-12 text-sentence-sm tracking-[-0.02em] text-ink md:col-span-12 md:mt-20 md:text-sentence">
      <p className="m-0">
        <span className="block">
          <span className={verb}>Buy</span>
          <span className={v}>{s.symbol}</span> when <span className={v}>RSI(2)</span> falls below <span className={`${v} ${n}`}>10</span>
        </span>
        <span className="block">
          <span className={`${verb} hidden md:inline-block`} aria-hidden="true" />
          and the close is above <span className={`${v} relative bg-paper-2 shadow-[0_0_0_6px_var(--paper-2)]`}>SMA(200)</span>.
        </span>
        <span className="block">
          <span className={verb}>Sell</span>
          when <span className={v}>RSI(2)</span> rises above <span className={`${v} ${n}`}>70</span>, or after{' '}
          <span className={v}>
            <span className={n}>10</span> days
          </span>
          .
        </span>
      </p>
      {/* A picture of the open popover, as the app draws it. It is not a control on this page. */}
      <div aria-hidden="true" className="absolute left-[690px] top-24 hidden h-px w-[238px] bg-rule-2 xl:block" />
      <div aria-hidden="true" className="absolute left-[928px] top-[52px] hidden w-[296px] rounded border border-rule bg-paper-3 py-2 text-base tracking-normal shadow-pop xl:block">
        <div className="px-4 py-2 text-sm text-ink-3">Compare the close with</div>
        {[
          ['SMA(50)', '50-day average'],
          ['SMA(200)', '200-day average'],
          ['EMA(200)', 'exponential'],
          ['Another indicator', ''],
        ].map(([a, b]) => (
          <div key={a} className={`flex justify-between px-4 py-2 ${a === 'SMA(200)' ? 'bg-paper-2 font-medium text-ink' : 'text-ink-2'}`}>
            {a}
            <span className="font-mono text-sm font-normal text-ink-3">{b}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Table1() {
  const st = s.stats;
  const rows: [string, string, string][] = [
    ['Total return', signedPct(st.totalReturn, 1), signedPct(st.buyHoldReturn, 1)],
    ['Annual return', pct(st.cagr, 1), pct(st.buyHoldCagr, 1)],
    ['Deepest fall', pct(st.maxDrawdown, 1), pct(st.buyHoldMaxDrawdown, 1)],
    ['Sharpe ratio', num(st.sharpe), num(st.buyHoldSharpe)],
    ['Trades, and the share that won', `${st.trades} · ${pct(st.winRate, 0)}`, '–'],
    ['Time in the market', pct(st.exposure, 0), '100%'],
    ['t-test, trades against holding', `p = ${P(st.excessPValue)}`, '–'],
  ];
  return (
    <table className="w-full border-collapse text-base">
      <caption className="caption-top pb-4 text-left text-sm text-ink-3">
        <b className="font-semibold text-ink">Table 1. </b>
        Standard statistics, after {s.costs.commissionBps} bp commission and {s.costs.slippageBps} bps slippage per side.
      </caption>
      <thead>
        <tr className="border-b border-ink text-left text-sm text-ink-3">
          <th scope="col" className="pb-2 font-medium">
            Statistic
          </th>
          <th scope="col" className="pb-2 text-right font-medium">
            The rule
          </th>
          <th scope="col" className="pb-2 pl-4 text-right font-medium">
            Buy and hold
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b]) => (
          <tr key={k} className="border-b border-rule">
            <th scope="row" className="py-3 text-left font-normal text-ink-2">
              {k}
            </th>
            <td className="whitespace-nowrap py-3 pl-4 text-right font-mono text-ink">{a}</td>
            <td className="whitespace-nowrap py-3 pl-4 text-right font-mono text-ink-3">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Landing() {
  const pl = s.placebo;
  const st = s.stats;
  const o = s.opt;
  const held = o.oos && o.oos.sharpe >= o.ins.sharpe * 0.5 && o.oos.ret > 0;
  const colophon: [string, ReactNode][] = useMemo(
    () => [
      ['Fills', 'The next bar’s open, after a signal on the close'],
      ['Bars', 'Daily by default, or weekly and monthly built from them, or the last two years hourly'],
      ['Costs', `Commission and slippage per side, ${s.costs.commissionBps} and ${s.costs.slippageBps} bps by default`],
      ['Placebo runs', `${SAMPLE.runs} per backtest, the same trades and holding periods at random, non-overlapping dates`],
      ['p-value', '(runs at least as good + 1) ÷ (runs + 1)'],
      ['Also reported', 'A t-test of trades against holding, bootstrap ranges and the deflated Sharpe ratio'],
      ['Optimizer', 'Grid search on the first 70%, one run on the last 30%, walk-forward folds and the probability of overfitting'],
      ['Across markets', `The same rule on a basket of up to ${MAX_BASKET} markets, with one combined p-value`],
      ['Live signal', 'The rule replayed on delayed quotes to the latest bar, with optional alerts'],
      ['Prices', `${bundled} bundled tickers, any Yahoo symbol, or a price file in most broker formats`],
      ['Your data', 'Stays in the browser. There is no account and no server-side storage'],
    ],
    [],
  );

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className={wrap}>
        <header className="flex h-16 items-center gap-4 md:h-20 md:gap-10">
          <Wordmark href="/" />
          <nav aria-label="Sections" className="ml-6 hidden gap-8 lg:flex">
            <a className={navLink} href="#idea">
              The idea
            </a>
            <a className={navLink} href="#answer">
              Reading the answer
            </a>
            <a className={navLink} href="#bench">
              The workbench
            </a>
            <a className={navLink} href="#method">
              Method and limits
            </a>
          </nav>
          <div className="flex-1" />
          <span className="hidden md:contents">
            <a className={navLink} href={REPO_URL} target="_blank" rel="noreferrer">
              Source
            </a>
            <ThemeToggle />
          </span>
          <a className={`${btn} h-10 px-4`} href="/app/">
            Open Placebo
          </a>
        </header>
      </div>

      <main id="main" tabIndex={-1} className="outline-none">
        <section aria-labelledby="hero-title" className={`${wrap} pt-12 md:pt-24`}>
          <div className={grid}>
            <p className="mb-6 font-mono text-sm text-ink-3 md:col-span-12">A free backtester with a control group</p>
            <h1 id="hero-title" className="text-hero-sm font-medium tracking-display text-ink md:col-span-8 md:text-hero">
              Every trading rule deserves a control group.
            </h1>
            <div className="mt-6 flex flex-col gap-6 self-end md:col-span-4 md:mt-0 md:pb-1.5">
              <p className="text-lg text-ink-2">
                Placebo replays your rule on real prices, then makes the very same trades {SAMPLE.runs} times at random dates. If the rule cannot clearly beat those placebo runs, its profits came from being
                in the market, not from its timing.
              </p>
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-6">
                <a className={`${btn} h-12 px-6`} href="/app/">
                  Open Placebo
                </a>
                <a className="link inline-flex min-h-10 items-center" href="#f1">
                  Read the example below
                </a>
              </div>
            </div>
          </div>

          <figure id="f1" className="mt-16 scroll-mt-6 md:mt-24">
            <FigHead title={`${s.strategy.replace('Mean Reversion', 'mean reversion')} on ${s.symbol}, against ${SAMPLE.runs} placebo runs`} level={2}>
              <span>
                beat <b>{pl.beat} of {SAMPLE.runs}</b>
              </span>
              <span>
                p = <b>{P(pl.pValue)}</b>
              </span>
              <span>
                {firstYear} to {lastYear}
              </span>
            </FigHead>
            <HeroFan />
            <Caption n={1}>
              Growth of each dollar traded by the rule (petrol line) and by {SAMPLE.runs} placebo runs that make the same {st.trades} trades, with the same holding periods and costs, at random dates (grey
              lines).<span className="hidden lg:inline"> The dots on the right show where every run finished.</span> Daily {s.symbol} prices, {longDate(s.first)} to {longDate(s.last)}, seed {SAMPLE.seed}.
            </Caption>
          </figure>
        </section>

        <section id="idea" aria-labelledby="idea-title" className={`${wrap} scroll-mt-6 pt-28 md:pt-40`}>
          <div className={grid}>
            <h2 id="idea-title" className={`${h2} md:col-span-5`}>
              Why a backtest needs a control group
            </h2>
            <div className={`${prose} mt-6 md:col-span-6 md:col-start-7 md:mt-0`}>
              <p>
                A new drug is tested against a sugar pill, because many patients get better anyway. Trading rules have the same problem. In a market that rose for most of two decades, almost any rule
                that buys will show a profit, and a backtest on its own cannot say whether the rule’s timing had anything to do with it.
              </p>
              <p>
                So Placebo builds a control group. Each placebo run keeps everything about your strategy except when it trades: the number of trades, how long each is held, the side, the size and the
                costs. Only the entry dates move, to random places in the same years. Five hundred runs show what chance alone produces, and where your rule sits among them.
              </p>
            </div>
            <figure className="mt-14 md:col-span-12 md:mt-24">
              <FigHead title="The same trades at different dates">
                <span>{s.bars.toLocaleString('en-GB')} trading days</span>
              </FigHead>
              <Timelines s={s} />
              <Caption n={2} className="mt-6">
                Each mark is one trade, its width the days it was held. The rule waits for a sharp two-day drop while {s.symbol} is above its 200-day average, so it makes no trade from{' '}
                {monthYear(gap.fromIso)} to {monthYear(gap.toIso)}. The placebo runs make the same {st.trades} trades wherever chance puts them.
              </Caption>
            </figure>
          </div>
        </section>

        <section id="answer" aria-labelledby="answer-title" className="mt-28 scroll-mt-0 bg-band py-24 text-on-band md:mt-40 md:py-32">
          <div className={`${wrap} ${grid}`}>
            <p className="font-mono text-sm text-on-band-2 md:col-span-12">Reading the answer</p>
            <h2 id="answer-title" className="mt-6 text-3xl font-medium tracking-tight md:col-span-9 md:text-4xl">
              {spell(pl.atLeast)} of the {SAMPLE.runs} runs did at least as well as the rule, so p&nbsp;=&nbsp;{P(pl.pValue)}.
            </h2>
            <figure className="mt-12 md:col-span-12 md:mt-20">
              <DotPlot s={s} />
              <figcaption className="mt-6 max-w-[760px] text-sm text-on-band-2">
                <b className="font-semibold text-on-band">Figure 3. </b>
                Total return of each placebo run, one dot per run. The open circles are the {lower(pl.atLeast)} runs that matched or beat the rule’s {signedPct(pl.actual, 1)}.
              </figcaption>
            </figure>
            <div className="mt-12 grid grid-cols-1 gap-6 md:col-span-12 md:mt-20 md:grid-cols-3 md:gap-8">
              {[
                [
                  'The p-value',
                  `It is the share of runs that did at least as well, counting the rule itself: (${pl.atLeast} + 1) out of (${SAMPLE.runs} + 1), or ${P(pl.pValue)}. ${
                    pl.pValue < 0.05 ? 'Below 0.05, timing this good would rarely come from chance alone.' : 'Above 0.05, chance alone matches this often enough that it may be luck.'
                  }`,
                ],
                [
                  'What it does not say',
                  `Holding ${s.symbol} for the whole period made ${signedPct(st.buyHoldReturn, 0)} against the rule’s ${signedPct(st.totalReturn, 0)}. Beating random timing is not the same as beating the market, so Placebo always shows the two side by side.`,
                ],
                [
                  'No bell curve assumed',
                  `The test makes no assumption about how returns are shaped. A t-test of the ${st.trades} trades against what holding made over the same days is reported beside it, and here it gives p = ${P(st.excessPValue)}.`,
                ],
              ].map(([t, p]) => (
                <div key={t} className="border-t border-band-rule pt-6">
                  <h3 className="text-lg font-semibold">{t}</h3>
                  <p className="mt-2 text-lg text-on-band-2">{p}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="bench" aria-labelledby="bench-title" className={`${wrap} scroll-mt-6 pt-28 md:pt-40`}>
          <div className={grid}>
            <h2 id="bench-title" className={`${h2} md:col-span-6`}>
              Write the rule the way you would say it
            </h2>
            <p className={`${prose} mt-6 self-end md:col-span-5 md:col-start-8 md:mt-0`}>
              Combine price, {s.indicators} indicators and plain numbers, or start from one of {lower(s.templates)} classic templates, on hourly, daily, weekly or monthly bars. Stops, targets, time limits
              and trading costs wait in one folded row until you need them. Every underlined word is a control.
            </p>
            <RuleSentence />

            <div className="mt-20 grid grid-cols-1 gap-16 md:col-span-12 md:mt-32 lg:grid-cols-3 lg:gap-8">
              <figure className="flex min-w-0 flex-col">
                <FigHead title="Price and trades" small />
                <Key
                  items={[
                    { label: `${s.symbol} close`, kind: 'line' },
                    { label: '200-day average', kind: 'sma' },
                    { label: 'In a trade', kind: 'shade' },
                  ]}
                />
                <PricePlate s={s} />
                <Caption n={4}>Every trade in 2019 and 2020. In the spring 2020 crash the close fell below its 200-day average and the rule stopped buying dips.</Caption>
              </figure>
              <figure className="flex min-w-0 flex-col">
                <FigHead title="Against buy and hold" small />
                <Key
                  items={[
                    { label: 'The rule', kind: 'strat' },
                    { label: 'Buy and hold', kind: 'hold' },
                  ]}
                />
                <EquityPlate s={s} />
                <Caption n={5}>
                  Growth of $1 on a log scale. The rule was in the market {pct(st.exposure, 0)} of the time and fell at most {pct(st.maxDrawdown, 1)}; holding {s.symbol} fell {pct(st.buyHoldMaxDrawdown, 1)}.
                </Caption>
              </figure>
              <figure className="flex min-w-0 flex-col">
                <FigHead title={`Optimizer, fitted on ${o.fitted[0]} to ${o.fitted[1]}`} small />
                <p className="-mt-2 mb-4 text-sm text-ink-2">Sharpe ratio by setting. Rows: sell above.</p>
                <HeatPlate s={s} />
                <Caption n={6}>
                  {spell(o.cells.length)} settings tried on the first {Math.round(SAMPLE.split * 100)}% of the history. The outlined cell, buy below {o.best.x} and sell above {o.best.y}, was then run once on the
                  years it never saw. The dot marks the template.
                </Caption>
              </figure>
            </div>

            <div className="mt-20 grid grid-cols-1 gap-16 md:col-span-12 md:mt-32 lg:grid-cols-12 lg:gap-x-8">
              <div className="lg:col-span-6">
                <Table1 />
              </div>
              <div className="lg:col-span-5 lg:col-start-8">
                <h3 className="text-xl font-medium tracking-head text-ink">The number to believe comes from years the optimizer never saw.</h3>
                <p className={`${prose} mt-4`}>
                  The optimizer tries every combination on the earlier part of the history, then runs the winner once on the later part. When a result falls apart there, the settings were fitted to the
                  past. {held ? 'This one held up.' : 'This one did not hold up.'}
                  {o.pbo != null &&
                    ` The grid as a whole is less reassuring: cut the fitted years in half every possible way, and the setting that won one half finished in the bottom half of the other ${pct(o.pbo, 0)} of the time, about what chance alone would give.`}
                </p>
                <dl className="mt-8 flex flex-wrap gap-x-12 gap-y-4 border-t border-rule pt-4">
                  {[
                    ['Sharpe, fitted years', num(o.ins.sharpe)],
                    ['Sharpe, unseen years', o.oos ? num(o.oos.sharpe) : '—'],
                    ['Trades, unseen', o.oos ? String(o.oos.trades) : '—'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex flex-col">
                      <dt className="text-sm text-ink-3">{k}</dt>
                      <dd className="font-mono text-stat text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </section>

        <section id="method" aria-labelledby="method-title" className="mt-28 scroll-mt-0 bg-paper-2 py-24 md:mt-40 md:py-32">
          <div className={`${wrap} ${grid}`}>
            <h2 id="method-title" className={`${h2} md:col-span-5`}>
              Method and limits
            </h2>
            <p className={`${prose} mt-6 self-end md:col-span-6 md:col-start-7 md:mt-0`}>
              Placebo is meant for anyone with a trading idea who wants an honest answer before putting money behind it. It places no trades and gives no advice. It says what your rules would have done, and
              how much of that luck could explain.
            </p>
            <div className={`${prose} mt-12 md:col-span-5 md:mt-20`}>
              <h3 className="mb-2 text-lg font-semibold text-ink">What the engine does</h3>
              <p>
                Rules are checked on each bar’s close and orders fill at the next bar’s open, so a signal never trades on information it did not have yet. Every fill pays the commission and slippage you
                set. Stops and targets are checked against the bar’s high and low, a gap through a stop fills at the open, and when both are hit in the same bar the stop wins. Prices are adjusted for
                splits and dividends, so buy and hold is a total-return benchmark.
              </p>
              <p>
                The placebo test was run on {summary.placebo.falseAlarms.n.toLocaleString('en-GB')} rules with no edge across {summary.tickers} tickers it was never tuned on, and passed{' '}
                {pct(summary.placebo.falseAlarms.rate, 1)} of them, close to the 5% it should.{' '}
                <a className="link" href="/validation/">
                  The validation page
                </a>{' '}
                has that check and the others.
              </p>
              <h3 className="mb-2 mt-10 text-lg font-semibold text-ink">What it cannot tell you</h3>
              <p>
                It tests one rule on one market at a time, or the same rule across a basket, so it cannot model portfolios, rotation between assets or the fills a real order book would give. The bundled
                tickers are today’s well-known names, which flatters any rule that buys them, and the data comes from Yahoo Finance as it is. A good p-value means the rule was unlikely to be random over
                this history, not that it will keep working. The more variations you try, the more likely one passes by chance, which is why the unseen-years check matters more than any single backtest.
              </p>
            </div>
            <div className="mt-12 md:col-span-6 md:col-start-7 md:mt-20">
              <dl className="border-t border-ink">
                {colophon.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[120px_minmax(0,1fr)] gap-4 border-b border-rule py-3 text-base md:grid-cols-[152px_minmax(0,1fr)] md:gap-6">
                    <dt className="text-ink-3">{k}</dt>
                    <dd className="text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="close-title" className={`${wrap} py-28 md:py-40`}>
          <div className={grid}>
            <h2 id="close-title" className="text-hero-sm font-medium tracking-display text-ink md:col-span-8 md:text-hero">
              Test the rule you already trust.
            </h2>
            <div className="mt-8 flex flex-col items-start gap-6 self-end md:col-span-4 md:mt-0 md:pb-1.5">
              <p className="text-lg text-ink-2">It opens on a classic rule for SPY, so there is a result on screen straight away. Change any underlined word and every figure follows.</p>
              <a className={`${btn} h-12 px-6`} href="/app/">
                Open Placebo
              </a>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter
        strip={
          <>
            <TradeStrip s={s} />
            <div className={`${wrap} flex justify-between pt-3 font-mono text-tick text-foot-ink-2`}>
              <span>
                The rule’s {st.trades} trades, {monthYear(s.first)} to {monthYear(s.last)}
              </span>
              <span className="hidden md:inline">Each mark is one trade</span>
            </div>
          </>
        }
        links={[
          { href: '/app/', label: 'Open the app' },
          { href: '#idea', label: 'The idea' },
          { href: '#method', label: 'Method and limits' },
          { href: '/validation/', label: 'How it was checked' },
          SOURCE_LINK,
        ]}
      />
    </>
  );
}
