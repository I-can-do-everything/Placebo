import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Code2 } from 'lucide-react';
import { Wordmark } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { BuiltBy } from '../components/Credits';
import { PlaceboTest, runPlacebo } from '../components/PlaceboTest';
import { Notice, Skeleton } from '../components/ui';
import { runBacktest } from '../core/engine';
import { computeStats } from '../core/metrics';
import { TEMPLATES } from '../core/strategy';
import { loadBars, type SymbolBars } from '../lib/data';
import { encodeSession } from '../lib/share';
import { dayISO, money, num, pct, signedPct } from '../lib/format';
import { REPO_URL } from '../lib/author';

const SAMPLE = TEMPLATES.find((t) => t.key === 'rsi-reversion') ?? TEMPLATES[0];
const SAMPLE_SYMBOL = 'SPY';
const SAMPLE_URL = `/app/#${encodeSession({ symbol: SAMPLE_SYMBOL, strategy: SAMPLE.strategy, startYear: null, endYear: null, interval: '1d' })}`;

const primaryCls =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-5 text-base font-semibold text-accent-ink transition-colors duration-150 hover:bg-accent-hover';
const secondaryCls =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-edge bg-surface px-5 text-base font-medium text-ink transition-colors duration-150 hover:bg-surface-2';

/** The real engine and placebo test, run on the bundled SPY snapshot. */
function LiveSample() {
  const [bars, setBars] = useState<SymbolBars | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadBars(SAMPLE_SYMBOL)
      .then((b) => alive && setBars(b))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const run = useMemo(() => {
    if (!bars) return null;
    const result = runBacktest(bars, SAMPLE.strategy, { initialCapital: 10_000 });
    return { result, stats: computeStats(result, bars.d), placebo: runPlacebo(bars, result, SAMPLE.strategy) };
  }, [bars]);

  if (error)
    return (
      <Notice tone="warn" title="The live example could not load">
        {error} The app itself works the same way; open it to run your own test.
      </Notice>
    );

  return (
    <figure className="m-0" aria-busy={!run}>
      <div className="rounded-t-lg border border-b-0 border-line bg-surface px-4 py-3">
        <h2 className="text-sm font-semibold text-ink-2">A live example, computed in your browser just now</h2>
        <p className="mt-1 text-sm leading-6 text-ink">
          The rule buys {SAMPLE_SYMBOL} after a sharp two-day drop while the price is still above its 200-day average, and sells on the rebound or after ten days at most.
        </p>
      </div>
      <div className="grid grid-cols-3 gap-px border border-line bg-line">
        {(run
          ? [
              ['Net return', signedPct(run.stats.totalReturn, 0), `buy and hold ${signedPct(run.stats.buyHoldReturn, 0)}`],
              ['Trades', String(run.stats.trades), `${pct(run.stats.winRate, 0)} winners`],
              ['Sharpe', num(run.stats.sharpe), `max drawdown ${pct(run.stats.maxDrawdown, 0)}`],
            ]
          : [
              ['Net return', null, null],
              ['Trades', null, null],
              ['Sharpe', null, null],
            ]
        ).map(([k, v, sub]) => (
          <div key={k} className="min-w-0 bg-surface px-3 py-2.5">
            <div className="text-sm text-ink-2">{k}</div>
            {v ? <div className="font-mono text-lg font-medium text-ink">{v}</div> : <Skeleton className="my-1 h-5 w-16" />}
            {sub ? <div className="text-xs text-ink-2">{sub}</div> : <Skeleton className="h-3 w-20" />}
          </div>
        ))}
      </div>
      <div className="[&>section]:rounded-t-none [&>section]:border-t-0">
        {run && bars ? (
          <PlaceboTest
            bars={bars}
            result={run.result}
            strategy={SAMPLE.strategy}
            placebo={run.placebo}
            compact
            headingLevel={3}
            vsHold={{ totalReturn: run.stats.totalReturn, buyHoldReturn: run.stats.buyHoldReturn, symbol: SAMPLE_SYMBOL }}
          />
        ) : (
          <section className="rounded-b-lg border border-line bg-surface p-4">
            <Skeleton className="mb-4 h-14" />
            <Skeleton className="h-32" />
            <Skeleton className="mt-3 h-4 w-2/3" />
          </section>
        )}
      </div>
      {run && bars && (
        <figcaption className="mt-2 text-sm text-ink-2">
          Daily SPY data from {dayISO(bars.d[0])} to {dayISO(bars.d[bars.d.length - 1])}, {money(10_000)} starting capital, 1 bp commission and 2 bps slippage per side.
        </figcaption>
      )}
    </figure>
  );
}

const STEPS: { title: string; text: string }[] = [
  {
    title: 'Choose a market and a period',
    text: 'Pick one of 24 bundled tickers such as SPY, QQQ, NVDA or Bitcoin, type any other Yahoo Finance symbol to fetch it live, or upload a daily price file from your broker. Then narrow the years if you want to test a particular stretch of history.',
  },
  {
    title: 'Write the rules in plain terms',
    text: 'Start from one of seven classic templates or describe your own entry and exit conditions by combining price, 22 indicators and numbers, for example “buy when the 2-day RSI falls below 10 while the close is above its 200-day average”. Add a stop, a target or a time limit, and set your trading costs.',
  },
  {
    title: 'Read the findings',
    text: 'Placebo replays the rules day by day and reports the return, drawdown, Sharpe ratio and every trade next to buying and holding. It then runs your exact trades 500 times at random dates and tells you, in a sentence, whether your timing beat that control group.',
  },
  {
    title: 'Check the settings on unseen data',
    text: 'The optimizer tries a grid of settings on the earlier part of the history only, then tests the winner once on the later part it never saw. If the result falls apart there, the settings were fitted to the past and you have saved yourself a bad trade.',
  },
];

export default function Landing() {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Wordmark href="/" />
          <nav aria-label="Page sections" className="ml-6 hidden items-center gap-1 md:flex">
            <a href="#how" className="rounded-md px-3 py-2 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
              How it works
            </a>
            <a href="#method" className="rounded-md px-3 py-2 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
              Method and limits
            </a>
            <a href="/validation/" className="rounded-md px-3 py-2 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
              Validation
            </a>
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
              <Code2 size={15} aria-hidden="true" /> Source
            </a>
          </nav>
          <div className="flex-1" />
          <ThemeToggle />
          <a href="/app/" className="hidden min-h-9 items-center rounded-md bg-ink px-3.5 text-sm font-semibold text-bg transition-opacity duration-150 hover:opacity-85 sm:inline-flex">
            Open the app
          </a>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section aria-labelledby="hero-title" className="mx-auto grid max-w-6xl items-start gap-10 px-4 pb-16 pt-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-14 lg:pt-16">
          <div className="min-w-0">
            <p className="mb-4 text-sm font-medium text-ink-2">Free, open source and private: everything runs in your browser.</p>
            <h1 id="hero-title" className="display text-3xl text-ink sm:text-4xl">
              Find out whether your trading rule beats random timing.
            </h1>
            <p className="mt-5 max-w-[38rem] text-lg leading-8 text-ink-2">
              Placebo is a backtester for anyone with a trading idea who wants an honest answer before putting money behind it. You write the entry and exit rules without code, it replays them on
              daily prices for stocks, ETFs and crypto, and then it runs the same trades 500 times at random dates. If your rules cannot clearly beat that control group, the edge is probably a
              placebo.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="/app/" className={primaryCls}>
                Open the app <ArrowRight size={18} aria-hidden="true" />
              </a>
              <a href={SAMPLE_URL} className={secondaryCls}>
                See an example: buying short dips
              </a>
            </div>
            <p className="mt-5 max-w-[38rem] text-sm leading-6 text-ink-2">
              There is no sign-up and no data subscription. Your strategies are never sent anywhere: the backtests run on your device, and the only network requests are for price data.
            </p>
          </div>
          <LiveSample />
        </section>

        <section id="how" aria-labelledby="how-title" className="scroll-mt-4 border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-14">
              <div>
                <h2 id="how-title" className="display text-2xl text-ink">
                  How it works
                </h2>
                <p className="mt-3 text-base leading-7 text-ink-2">
                  Placebo is meant for self-directed traders, students and anyone learning systematic trading who wants to check an idea in minutes rather than set up a Python project. It does not
                  place trades and it does not give advice; it tells you what your rules would have done and how much of that luck could explain.
                </p>
              </div>
              <ol className="border-t border-ink">
                {STEPS.map((s, i) => (
                  <li key={s.title} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 border-b border-line py-5">
                    <span className="mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-sm border border-ink text-sm font-semibold text-ink" aria-hidden="true">
                      {i + 1}
                    </span>
                    <div>
                      <h3 className="text-lg font-semibold leading-7 text-ink">{s.title}</h3>
                      <p className="mt-1 text-base leading-7 text-ink-2">{s.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-2">
              <a href="/app/" className={primaryCls}>
                Open the app <ArrowRight size={18} aria-hidden="true" />
              </a>
              <span className="text-sm text-ink-2">
                It opens with a classic trend rule on SPY, buying when the 50-day average price crosses above the 200-day average, so there is a result on screen straight away.
              </span>
            </div>
          </div>
        </section>

        <section id="method" aria-labelledby="method-title" className="scroll-mt-4 border-t border-line">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 id="method-title" className="display text-2xl text-ink">
              Method and limits
            </h2>
            <div className="mt-6 grid gap-10 lg:grid-cols-2 lg:gap-14">
              <div className="space-y-4 text-base leading-7 text-ink-2">
                <h3 className="text-lg font-semibold text-ink">What the engine does</h3>
                <p>
                  Rules are evaluated on each day's close and orders fill at the next day's open, so a signal can never trade on information it did not have yet. Every fill pays the commission and
                  slippage you set. Stops and targets are checked against the day's high and low, a gap through a stop fills at the open, and when a stop and a target are both hit on the same day
                  the stop wins. Prices are adjusted for splits and dividends, so buy and hold is a total-return benchmark.
                </p>
                <p>
                  Two checks guard against luck. A one-sided t-test asks whether the average trade beat holding the market for the same number of days. The placebo test keeps your number of
                  trades, their holding periods, side, size and costs and moves only the entry dates, 500 times; its p-value is the share of those random runs that did at least as well as you,
                  and it makes no assumption about how returns are distributed. Both were run on thousands of strategies with no edge to check that they raise a false alarm about 5% of the
                  time, and the indicators and trade accounting were checked against TA-Lib and a separately written engine;{' '}
                  <a className="link" href="/validation/">
                    the validation page
                  </a>{' '}
                  has the numbers.
                </p>
              </div>
              <div className="space-y-4 text-base leading-7 text-ink-2">
                <h3 className="text-lg font-semibold text-ink">What it cannot tell you</h3>
                <p>
                  Placebo tests one symbol at a time on daily bars, so it cannot model portfolios, rotation between assets or intraday execution. The bundled tickers are today's well-known names,
                  which flatters any strategy that buys them, and the data comes from Yahoo Finance as is, without the cleaning a commercial feed would do.
                </p>
                <p>
                  A good p-value means the rules were unlikely to be random over this history; it does not mean they will keep working. The more variations you try, the more likely one of them
                  passes by chance, which is why the out-of-sample check matters more than any single backtest. Treat every result as hypothetical and none of it as investment advice.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-2xl space-y-2 text-sm leading-6 text-ink-2">
            <BuiltBy />
            <p>Market data comes from Yahoo Finance as is. Placebo is educational software and nothing it shows is investment advice.</p>
          </div>
          <a href="/app/" className={`${secondaryCls} shrink-0`}>
            Open the app
          </a>
        </div>
      </footer>
    </>
  );
}
