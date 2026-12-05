import type { ReactNode } from 'react';
import { Wordmark } from '../components/Brand';
import { ThemeToggle } from '../components/ThemeToggle';
import { SiteFooter, SOURCE_LINK } from '../components/Credits';
import { REPO_URL } from '../lib/author';
import { num, pct } from '../lib/format';
import correctness from './results/correctness.json';
import calibration from './results/calibration.json';
import overfitting from './results/overfitting.json';
import breadth from './results/breadth.json';
import breadthDev from './results/breadth-dev.json';
import timeframes from './results/timeframes.json';
import live from './results/live.json';
import summaryJson from './results/summary.json';

/** What each indicator was compared with. */
const REFERENCE: Record<string, string> = {
  SMA: 'TA-Lib SMA',
  EMA: 'TA-Lib EMA',
  WMA: 'TA-Lib WMA',
  BB: 'TA-Lib BBANDS',
  KC: 'TA-Lib EMA and ATR',
  DC: 'pandas rolling high and low',
  VWAP: 'pandas rolling sums',
  ST: 'Written from the definition, TA-Lib ATR',
  PSAR: 'TA-Lib SAR',
  RSI: 'TA-Lib RSI',
  MACD: 'TA-Lib EMAs, from the definition',
  'MACD-talib': 'TA-Lib MACD',
  STOCH: 'TA-Lib STOCH',
  ADX: 'Written from Wilder (1978)',
  'ADX-talib': 'TA-Lib ADX, PLUS_DI, MINUS_DI',
  ATR: 'TA-Lib ATR',
  ATRP: 'TA-Lib NATR',
  CCI: 'TA-Lib CCI',
  ROC: 'TA-Lib ROC',
  WILLR: 'TA-Lib WILLR',
  MFI: 'TA-Lib MFI',
  ZSCORE: 'pandas rolling mean and deviation',
  OBV: 'TA-Lib OBV',
  VOLSMA: 'TA-Lib SMA of volume',
};

const NOTES: Record<string, string> = {
  'MACD-talib': 'TA-Lib starts the fast average late to line it up with the slow one; only the warm-up differs.',
  'ADX-talib': 'TA-Lib seeds its smoothing with one bar fewer than Wilder; only the warm-up differs.',
  STOCH: 'TA-Lib leaves %K empty until %D has a value; Placebo shows %K two bars earlier.',
};

type Err = { series: string; n: number; maxAbs: number; maxRel: number; maskMismatch: number };

/** One row per indicator: the worst error over its outputs and both settings. */
function byIndicator(rows: Err[]) {
  const m = new Map<string, { n: number; maxAbs: number; maxRel: number; mask: number; settings: Set<string> }>();
  for (const r of rows) {
    const id = r.series.slice(0, r.series.indexOf('('));
    const set = r.series.slice(r.series.indexOf('('), r.series.indexOf(')') + 1);
    const g = m.get(id) ?? { n: 0, maxAbs: 0, maxRel: 0, mask: 0, settings: new Set<string>() };
    g.n += r.n;
    g.maxAbs = Math.max(g.maxAbs, r.maxAbs);
    g.maxRel = Math.max(g.maxRel, r.maxRel);
    g.mask += r.maskMismatch;
    g.settings.add(set);
    m.set(id, g);
  }
  return m;
}

/** Small numbers in scientific notation with a real superscript: 1.2 × 10⁻¹⁵. */
const sci = (x: number): ReactNode => {
  if (x === 0) return '0';
  if (!(x < 1e-3)) return num(x, 4);
  const [m, e] = x.toExponential(1).split('e');
  return (
    <>
      {m} × 10<sup className="text-[0.75em]">{e.replace('-', '−')}</sup>
    </>
  );
};

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 pt-20 first:pt-0 md:pt-28">
      <h2 id={`${id}-title`} className="border-t border-ink pt-4 text-xl font-medium tracking-head text-ink">
        {title}
      </h2>
      <div className="mt-6 space-y-6">{children}</div>
    </section>
  );
}

function P({ children }: { children: ReactNode }) {
  return <p className="max-w-[44rem] text-base text-ink-2">{children}</p>;
}

function Table({ caption, head, rows, numeric = [] }: { caption: string; head: string[]; rows: ReactNode[][]; numeric?: number[] }) {
  return (
    // The caption sits above the scrolling region so it wraps on phones instead of being cut off.
    <div className="py-2">
      <p aria-hidden="true" className="pb-4 text-sm font-semibold text-ink">
        {caption}
      </p>
      <div className="scroll-thin overflow-x-auto" role="region" aria-label={`${caption}, scrollable`} tabIndex={0}>
        <table className="table-rule min-w-[640px] text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={numeric.includes(i) ? 'text-right' : ''}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="text-left font-normal text-ink">
                      {c}
                    </th>
                  ) : (
                    <td key={j} className={numeric.includes(j) ? 'whitespace-nowrap text-right font-mono text-ink' : 'text-ink-2'}>
                      {c}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Rate = { rate: number; n: number; se: number };
type MethodRates = { at05: Rate; at10: Rate; at01: Rate; ks: number };
type ScenarioSummary = { tests: number; judged: number; shipped: MethodRates; exits: MethodRates; exitsDrift: MethodRates; tTest: { at05: Rate }; tTestExcess: { at05: Rate } };
const cal = calibration as unknown as { tickers: string[]; runsPerTest: number; minTrades: number; byScenario: Record<string, ScenarioSummary>; byRisk: Record<string, ScenarioSummary> };

const SCENARIO: Record<string, string> = {
  'coin-real': 'Coin-flip entries and exits on real prices',
  'rules-shuffled': 'Indicator rules on shuffled price histories',
};
const RISK: Record<string, string> = {
  'rules only': 'Exit rules only',
  stop: 'Stop loss',
  target: 'Take profit',
  'stop+target': 'Stop loss and take profit',
  trailing: 'Trailing stop',
  time: 'Time limit',
};
const pm = (r: Rate) => `${pct(r.rate)} ± ${pct(1.96 * r.se)}`;

type BootRow = { process: string; label: string; days: number; blockLength: number; sharpe: number; cagr: number; maxDrawdown: number; sharpeWidth: number; reps: number };
type Group = { n: number; meanHoldoutSharpe: number; holdoutPositive: number; meanInSampleSharpe: number };
type Pred = { n: number; bias: number; mae: number; spearman: number };
const of = overfitting as unknown as {
  tickers: string[];
  grid: string;
  bootstrap: { reps: number; samplesPerRep: number; rows: BootRow[] };
  nullSearch: { n: number; naivePsrAbove95: number; dsrAbove95: number; meanBestSharpe: number; meanPbo: number; pboAbove50: number };
  realSearch: {
    n: number;
    overall: Group;
    naivePsr: { above: Group; below: Group };
    dsr: { above: Group; below: Group };
    predictHoldoutSharpe: { inSampleWinner: Pred; walkForward: Pred };
    pbo: { n: number; meanPbo: number; high: { n: number; winnerBelowMedian: number; meanRank: number }; low: { n: number; winnerBelowMedian: number; meanRank: number }; spearmanPboVsRank: number };
  };
};

const summaryDate = (summaryJson as { generated: string }).generated;

export default function Validation() {
  const steady = byIndicator(correctness.indicatorsSteady as Err[]);
  const all = byIndicator(correctness.indicatorsAll as Err[]);
  const eng = correctness.engine;
  const nulls = ['coin-real', 'rules-shuffled'].filter((k) => cal.byScenario[k]);
  const edges = Object.keys(cal.byScenario).filter((k) => k.startsWith('edge-'));
  const rs = of.realSearch;
  const boot = of.bootstrap.rows.filter((r) => r.days === 2520);

  const contents = [
    ['#engine', 'Indicators and engine'],
    ['#placebo', 'Placebo test and t-test'],
    ['#ranges', 'Ranges for the headline figures'],
    ['#overfitting', 'Overfitting checks'],
    ['#breadth', 'Across markets'],
    ['#bars', 'Bar sizes'],
    ['#live', 'Live signals'],
    ['#data', 'Data sources'],
  ];

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-20">
        <header className="flex h-16 items-center gap-6 md:h-20 md:gap-10">
          <Wordmark href="/" />
          <span aria-hidden="true" className="hidden h-6 w-px bg-rule-2 md:block" />
          <span className="hidden text-ink-2 md:inline">How it was checked</span>
          <div className="flex-1" />
          <span className="hidden md:contents">
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center font-medium text-ink-2 transition-colors duration-150 hover:text-ink">
              Source
            </a>
            <ThemeToggle />
          </span>
          <a href="/app/" className="inline-flex h-10 shrink-0 items-center rounded bg-brand px-4 font-semibold text-on-brand transition-colors duration-150 hover:bg-brand-hover">
            Open Placebo
          </a>
        </header>
      </div>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] px-6 pb-28 outline-none md:px-10 md:pb-40 xl:px-20">
        <div className="grid grid-cols-1 pt-12 md:grid-cols-12 md:gap-x-8 md:pt-24">
          <p className="mb-6 font-mono text-sm text-ink-3 md:col-span-12">Validation · run on {summaryDate}</p>
          <h1 className="text-3xl font-medium tracking-tight text-ink md:col-span-8 md:text-4xl">How Placebo’s numbers were checked</h1>
          <div className="mt-8 space-y-4 md:col-span-8 md:mt-10 [&_p]:text-lg">
            <P>
              A backtester is only useful if its numbers can be trusted, so every figure Placebo shows was checked against something independent. The indicators and the trade accounting were
              recomputed with TA-Lib and a separately written engine on {correctness.tickers.length} real tickers. The placebo test and the t-test were run on thousands of strategies that cannot have
              an edge, to count how often they raise a false alarm, and on strategies with an edge of known size, to see how often they find it. The overfitting checks were tried on shuffled
              histories and on the last 30% of real histories that no fitting step ever saw.
            </P>
            <P>
              Choices made while building the checks were made on half of the 70 tickers, and the figures reported here come from the other half, which was held back until the end. The 70 were
              picked in 2026 from markets that are large today, with no delisted or failed companies among them, so the absolute figures on real histories, such as Sharpe ratios on the last 30%,
              are flattered by hindsight; read them for how the methods compare with each other, not as what a strategy would earn. Everything is
              reproducible with <code className="font-mono text-ink">npm run eval</code>; the method and the full tables are in VALIDATION.md in the{' '}
              <a className="link" href={REPO_URL}>
                source repository
              </a>
              .
            </P>
          </div>
        </div>

        <div className="mt-16 grid grid-cols-1 md:mt-24 lg:grid-cols-12 lg:gap-x-8">
          <nav aria-label="On this page" className="mb-16 lg:col-span-3 lg:mb-0">
            <div className="lg:sticky lg:top-8">
              <p className="border-t border-ink pb-2 pt-4 text-sm text-ink-3">On this page</p>
              <ol className="text-base">
                {contents.map(([h, t], i) => (
                  <li key={h} className="border-b border-rule">
                    <a href={h} className="flex min-h-10 items-center gap-3 py-1 text-ink-2 transition-colors duration-150 hover:text-ink">
                      <span className="w-5 font-mono text-sm text-ink-3">{i + 1}</span>
                      {t}
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          </nav>
          <div className="min-w-0 lg:col-span-9">
        <Section id="engine" title="Indicators and engine">
          <P>
            Every indicator output was recomputed in Python at its default setting and at a second setting, on the full daily history of {correctness.tickers.length} tickers, and compared bar by
            bar. Indicators that smooth over all earlier bars depend on how the smoothing is started, which differs between libraries, so they are compared again after a warm-up of ten times their
            longest period. Errors are the largest gaps found anywhere, relative errors are measured against the reference value.
          </P>
          <Table
            caption="Largest gap between Placebo and the reference, per indicator"
            head={['Indicator', 'Reference', 'Max relative error after warm-up', 'Max relative error, all bars', 'Bars compared', 'Note']}
            numeric={[2, 3, 4]}
            rows={[...steady.entries()].map(([id, g]) => [
              id,
              REFERENCE[id] ?? id,
              sci(g.maxRel),
              sci(all.get(id)?.maxRel ?? NaN),
              g.n.toLocaleString(),
              NOTES[id] ?? (g.maxRel < 1e-6 ? 'Matches to rounding.' : ''),
            ])}
          />
          <P>
            The engine was checked by replaying {eng.runs} backtests ({eng.runs / correctness.tickers.length} strategy setups on each ticker, covering long and short trades, every kind of exit,
            partial position sizes and high costs) through an engine written separately in Python from the execution rules alone. Of {eng.tradesCompared.toLocaleString()} trades, {eng.indexMismatches}{' '}
            had a different entry or exit day and {eng.reasonMismatches} a different exit reason; fill prices differed by at most {sci(eng.maxPriceRelErr)} and the equity curves by at most{' '}
            {sci(eng.maxEquityRelErr)} of their value. Rule signals recomputed from the reference indicators disagreed on {correctness.signals.disagree} of{' '}
            {correctness.signals.bars.toLocaleString()} bars.
          </P>
          <P>
            The check found nine things to fix, all now fixed at the source and covered by tests. The money flow index counted a day as up or down when two identical typical prices differed only in the last binary
            digit, which moved it by as much as 36 points on bond ETFs. The parabolic SAR could place a new stop inside the bar that reversed it, against Wilder's rules. ATR and the indicators
            built on it counted a true range for the first bar, which has no previous close. On-balance volume started at zero rather than at the first day's volume. Crypto, which trades every day,
            was annualized with 252 days, understating its volatility and Sharpe ratio by about a fifth. And the t-test used the normal curve instead of Student's t, which made small samples look
            more significant than they are. A close exactly equal to its own average could count as a hair above or below it depending on rounding, which changed 16 signals in 8.7 million bars;
            values that agree to ten significant digits now count as equal. A 100% short through a long rally could lose more than its capital and then keep trading with negative equity; such a
            trade is now closed the day the money runs out, as a margin call would. And a trade stopped out did not count the stop price in its worst excursion; now it does.
          </P>
        </Section>

        <Section id="placebo" title="Placebo test and t-test">
          <P>
            A test at p &lt; 0.05 should raise a false alarm on about 5% of strategies that have no edge. Two kinds of no-edge strategy were used on the {cal.tickers.length} held-out tickers:
            entries and exits decided by a coin flip on real prices, with every kind of stop, target and time limit, and the seven template rules with random settings on price histories whose days
            were shuffled, so that the past says nothing about the future while the drift, gaps and ranges stay real. Only strategies with at least {cal.minTrades} trades count, as in the app,
            and each test used {cal.runsPerTest} placebo runs. The ± figures are 95% margins of error.
          </P>
          <Table
            caption="False alarms at p < 0.05 on strategies with no edge"
            head={['Strategies', 'Tested', 'Placebo test (in the app)', 'Candidate: own exits', 'Candidate: own exits, drift removed', 't-test, mean above zero', 't-test against holding (in the app)']}
            numeric={[1, 2, 3, 4, 5, 6]}
            rows={nulls.map((k) => {
              const s = cal.byScenario[k];
              return [SCENARIO[k], String(s.judged), pm(s.shipped.at05), pm(s.exits.at05), pm(s.exitsDrift.at05), pm(s.tTest.at05), pm(s.tTestExcess.at05)];
            })}
          />
          <P>
            The placebo test as it ships stays close to 5% overall. On the development tickers it ran high for strategies that leave at a take profit, so two variants that leave each random trade
            through the strategy's own exits were tried. They helped little there and did not beat the shipped test on the held-out tickers: they ran above 5% on rule-based strategies and higher
            than the shipped test for take-profit exits too, so the app keeps the original and says next to the result when a take profit makes it less reliable. The plain t-test, which asks
            only whether the average trade made money, fired far too often: in a rising market random entries make money too. The app now tests trades against holding the market for the same
            number of days instead, which stays at or below 5% for both kinds of no-edge strategy.
          </P>
          <Table
            caption="False alarms at p < 0.05 by exit type, both kinds of no-edge strategy together"
            head={['Exit type', 'Tested', 'Placebo test (in the app)', 'Candidate: own exits, drift removed', 't-test against holding']}
            numeric={[1, 2, 3, 4]}
            rows={Object.entries(cal.byRisk).map(([k, s]) => [RISK[k] ?? k, String(s.judged), pm(s.shipped.at05), pm(s.exitsDrift.at05), pm(s.tTestExcess.at05)])}
          />
          <P>
            To measure power, coin-flip strategies with a fixed holding period were given a planted edge: a share of their would-be entries was kept only when the next few days went the trade's
            way. The table shows how often each test found the edge at p &lt; 0.05. A small edge is hard to tell from luck with a few dozen trades, which is the honest answer the app gives.
          </P>
          <Table
            caption="Share of strategies with a planted edge that each test detected at p < 0.05"
            head={['Share of entries with foresight', 'Tested', 'Placebo test', 't-test against holding']}
            numeric={[1, 2, 3]}
            rows={edges.map((k) => {
              const s = cal.byScenario[k];
              return [k === 'edge-0' ? 'None (no edge)' : pct(+k.slice(5), 0), String(s.judged), pm(s.shipped.at05), pm(s.tTestExcess.at05)];
            })}
          />
        </Section>

        <Section id="ranges" title="Ranges for the headline figures">
          <P>
            The results page shows a 90% range for the CAGR and the Sharpe ratio, and a range for the deepest drawdown, by resampling the strategy's daily returns in blocks of about a month. To check
            them, return series were simulated {of.bootstrap.reps} times from processes whose true values are known, ten years at a time, and each range was tested on whether it held the truth. For
            the drawdown, which has no single true value, the test is whether a fresh ten years from the same process fell inside the range.
          </P>
          <Table
            caption="How often the 90% ranges held the true value, ten simulated years"
            head={['Simulated returns', 'Block length in days', 'Sharpe ratio', 'CAGR', 'Drawdown of a fresh period']}
            numeric={[1, 2, 3, 4]}
            rows={boot.map((r) => [r.label, String(r.blockLength), pct(r.sharpe, 0), pct(r.cagr, 0), pct(r.maxDrawdown, 0)])}
          />
          <P>
            The Sharpe and CAGR ranges hold the truth close to 90% of the time. Resampling in blocks matters when returns carry momentum from one day to the next, where single-day resampling makes
            the ranges too narrow, and costs nothing when they do not, so the app uses blocks. The drawdown range is too narrow: a fresh period's drawdown fell inside it less often than 90%,
            because the deepest fall depends heavily on the average return, which is itself uncertain. The app says so next to it.
          </P>
        </Section>

        <Section id="overfitting" title="Overfitting checks">
          <P>
            The optimizer's checks were tried on {of.grid.replace('7 by 7', '7-by-7 grids of')}, run on every held-out ticker. Under the null, on shuffled histories with the drift removed so that
            no setting has a real edge, the best of each grid looked convincing far too often when judged on its own. The deflated Sharpe ratio, which allows for the number of settings tried,
            removed nearly all of those false discoveries.
          </P>
          <Table
            caption="Grid searches with no real edge: share whose winner passed at 95%"
            head={['Check', 'Searches', 'Passed']}
            numeric={[1, 2]}
            rows={[
              ['Probability the winner’s Sharpe ratio is above zero, ignoring the search', String(of.nullSearch.n), pct(of.nullSearch.naivePsrAbove95)],
              ['Deflated Sharpe ratio (in the app)', String(of.nullSearch.n), pct(of.nullSearch.dsrAbove95)],
            ]}
          />
          <P>
            On real histories, each grid was fitted on the first 70% of the data and the winner was then traded on the last 30%, which nothing had seen. On the development tickers, winners that
            passed the deflated Sharpe ratio did better there than those that did not. On the held-out tickers below they did not: both groups averaged about the same Sharpe ratio on the unseen
            stretch. Passing the deflated Sharpe ratio is good evidence against pure luck, as the shuffled histories show, but it is not a forecast of how a strategy will do next.
          </P>
          <Table
            caption="Grid winners on the unseen last 30% of real histories"
            head={['Group', 'Searches', 'Sharpe in-sample', 'Sharpe on unseen data', 'Positive on unseen data']}
            numeric={[1, 2, 3, 4]}
            rows={[
              ['All grid winners', rs.overall],
              ['Deflated Sharpe ratio 95% or more', rs.dsr.above],
              ['Deflated Sharpe ratio below 95%', rs.dsr.below],
              ['Undeflated probability 95% or more', rs.naivePsr.above],
              ['Undeflated probability below 95%', rs.naivePsr.below],
            ].map(([k, g]) => {
              const x = g as Group;
              return [k as string, String(x.n), num(x.meanInSampleSharpe), num(x.meanHoldoutSharpe), pct(x.holdoutPositive, 0)];
            })}
          />
          <P>
            Walk-forward optimization re-fits the grid on all earlier data before each of five later stretches, so every test day is unseen. As an estimate of the Sharpe ratio on the final 30%,
            the in-sample winner's own figure was too high by {num(rs.predictHoldoutSharpe.inSampleWinner.bias)} on average; the walk-forward figure was off by{' '}
            {num(rs.predictHoldoutSharpe.walkForward.bias)}, so it removes most of the optimism. It is not more precise case by case, though: its average absolute error was{' '}
            {num(rs.predictHoldoutSharpe.walkForward.mae)} against {num(rs.predictHoldoutSharpe.inSampleWinner.mae)}, and neither figure ranked the strategies by how they later did.
          </P>
          <Table
            caption="Estimating the Sharpe ratio on the unseen last 30%"
            head={['Estimate', 'Searches', 'Average error', 'Average absolute error', 'Rank correlation with the result']}
            numeric={[1, 2, 3, 4]}
            rows={[
              ['In-sample winner’s Sharpe ratio', rs.predictHoldoutSharpe.inSampleWinner],
              ['Walk-forward Sharpe ratio', rs.predictHoldoutSharpe.walkForward],
            ].map(([k, p]) => {
              const x = p as Pred;
              return [k as string, String(x.n), num(x.bias), num(x.mae), num(x.spearman)];
            })}
          />
          <P>
            The probability of backtest overfitting is about right on average but did not tell individual searches apart. Across the real searches it averaged {pct(rs.pbo.meanPbo, 0)}, and
            winners of searches with a high probability did no worse on the unseen data than the rest; if anything they did slightly better. On shuffled histories it averaged{' '}
            {pct(of.nullSearch.meanPbo, 0)}, as it should when no setting is better than another. The app shows it as a reminder of how often a grid's winner is an accident, not as a verdict on
            one search.
          </P>
          <Table
            caption="Probability of backtest overfitting against what happened on unseen data"
            head={['Searches with', 'Searches', 'Winner in the bottom half on unseen data', 'Winner’s average rank on unseen data']}
            numeric={[1, 2, 3]}
            rows={[
              ['Probability 50% or more', String(rs.pbo.high.n), pct(rs.pbo.high.winnerBelowMedian, 0), pct(rs.pbo.high.meanRank, 0)],
              ['Probability below 50%', String(rs.pbo.low.n), pct(rs.pbo.low.winnerBelowMedian, 0), pct(rs.pbo.low.meanRank, 0)],
            ]}
          />
        </Section>

        <Section id="breadth" title="The same rules across many markets">
          <P>
            An edge that shows up on one ticker and nowhere else is more likely luck, so the app can run the same rules on every market in a basket and test the basket as a whole: the average log
            growth from the strategy's trades across the markets, against the same average for each placebo run. Markets in a basket move together, and the same rules trade them on about the same
            days, so a test that treats them as independent fires too often. The shipped test draws the same random numbers for run r of every market, so its placebo trades also fall on about the
            same dates. That design was chosen on the development half, where it fired on {pct(breadthDev.pooledNull['combined-common'].rate)} of no-edge baskets against{' '}
            {pct(breadthDev.pooledNull['combined-independent'].rate)} for independent placebos. On the held-out half, with baskets of {breadth.basketSize} markets that share a calendar:
          </P>
          <Table
            caption="Share of baskets flagged at p < 0.05, held-out tickers, with 95% margins"
            head={['Baskets', 'Number', 'One market alone', 'Combined test (shipped)', 'Independent placebos', 'Count of markets passing', 'Fisher’s method']}
            numeric={[1, 2, 3, 4, 5, 6]}
            rows={breadth.table.map((r) => [
              ({ 'coin-shared': 'No edge: one coin flip shared by every market, real prices', 'rules-joint': 'No edge: indicator rules on histories shuffled together', 'edge-0.1': 'Planted 10% edge in every market', 'edge-0.2': 'Planted 20% edge in every market' } as Record<string, string>)[r.scenario] ?? r.scenario,
              String(r.baskets),
              ...(['single', 'combined-common', 'combined-independent', 'count-binomial', 'fisher'] as const).map((k) => `${pct(r[k].rate)} ± ${pct(r[k].moe)}`),
            ])}
          />
          <P>
            On no-edge baskets the combined test stayed at or below its 5% level, while independent placebos and Fisher's method fired more than three times as often when every market traded on the same
            days. Counting how many markets pass is safe but blunt: it needs three of {breadth.basketSize} before it fires, and it found a planted 20% edge in{' '}
            {pct(breadth.table.find((r) => r.scenario === 'edge-0.2')!['count-binomial'].rate, 0)} of baskets, against {pct(breadth.table.find((r) => r.scenario === 'edge-0.2')!['combined-common'].rate, 0)} for the combined test and{' '}
            {pct(breadth.table.find((r) => r.scenario === 'edge-0.2')!.single.rate, 0)} for one market tested alone. The app also repeats the combined test without the market that did best, so a result carried by
            one ticker is called out, and it notes that preset baskets hold today's members, which over past years means survivors only.
          </P>
        </Section>

        <Section id="bars" title="Hourly, weekly and monthly bars">
          <P>
            Weekly and monthly bars are built in the browser from the daily ones, with weeks starting on Monday. Hourly bars come from Yahoo, which keeps about two years of them and does not adjust
            them for dividends. The engine, the indicators and the placebo test count bars, so they work unchanged; annual figures use 52 bars a year for weeks, 12 for months and, for hours, the
            number actually seen per year, which is about 1,764 for US stocks and 8,766 for crypto. To check the bars themselves, they were compared with Yahoo's own for {timeframes.tickers.length}{' '}
            held-out tickers.
          </P>
          <Table
            caption="Bars compared with Yahoo Finance's own"
            head={['Check', 'Bars', 'Close within 0.01%', 'Open, high and low within 0.01%']}
            numeric={[1, 2, 3]}
            rows={[
              ['Weekly bars against Yahoo weekly bars', String(timeframes.coarse['1wk'].matched), pct(timeframes.coarse['1wk'].close.within1bp), pct(timeframes.coarse['1wk'].openHighLow.within1bp)],
              ['Monthly bars against Yahoo monthly bars', String(timeframes.coarse['1mo'].matched), pct(timeframes.coarse['1mo'].close.within1bp), pct(timeframes.coarse['1mo'].openHighLow.within1bp)],
              [
                'Hourly bars combined into days, against official daily bars',
                String(timeframes.hourly.matched),
                pct(timeframes.hourly.close.within1bp),
                pct(Math.min(timeframes.hourly.open.within1bp, timeframes.hourly.high.within1bp, timeframes.hourly.low.within1bp)),
              ],
            ]}
          />
          <P>
            Every weekly and monthly bar whose open, high or low differs holds an ex-dividend day: Yahoo scales a whole week or month by its last day's adjustment, while Placebo adjusts each day
            by its own. Closes and volumes match exactly. Hourly bars combined into days match the official close to within 0.1% on {pct(timeframes.hourly.close.within10bp, 0)} of days; the rest is the
            closing auction, which prints a moment after the last hourly trade. The check also caught a bug before release: summer hours were placed an hour early, because Yahoo reports the
            time-zone offset of the day of the request. Bars now take the offset that applied on their own day.
          </P>
        </Section>

        <Section id="live" title="Live signals">
          <P>
            The Live signal tab replays the rules with the backtest's engine up to the latest bar, with the latest prices joined on, and reads the order the latest close gives for the next open. On
            every held-out ticker and template, at 25 points in each history, its reading at the close of one bar was compared with what the engine actually did on the next bar:{' '}
            {live.consistency.checks.toLocaleString('en-US')} checks and {live.consistency.mismatches} mismatches, covering {live.consistency.entries} entry and {live.consistency.exits} exit orders.
          </P>
          <P>
            While a day is still trading, a signal on its bar is provisional. To see how often one survives, the day's bar was rebuilt from hourly bars after one, three and six hours of trading on{' '}
            {live.tickers.length} held-out US stocks and funds over the last two years ({live.days.toLocaleString('en-US')} ticker-days), and the seven templates' rules were read on it and again on the
            official daily bar after the close. A new signal is a rule group that holds today but did not hold at yesterday's close.
          </P>
          <Table
            caption="New provisional signals against the close"
            head={['Hours of trading seen', 'New provisional signals', 'Still there at the close', 'Closing signals already showing']}
            numeric={[1, 2, 3]}
            rows={live.pooled.map((r) => [String(r.hours), r.provisional.toLocaleString('en-US'), pct(r.held ?? NaN), pct(r.caught ?? NaN)])}
          />
          <P>
            About one provisional signal in five seen after the first hour is gone by the close, and about one in twelve seen half an hour before it. Slow rules such as the 50 and 200-day cross
            rarely change during a day, while fast ones such as a two-day RSI or a touch of a band change most. Prices from Yahoo Finance can also trail the market by up to 15 to 20 minutes, so
            the app labels its prices as delayed unless a real-time provider is set up on the server.
          </P>
        </Section>

        <Section id="data" title="Data sources">
          <P>
            All prices are daily bars from the Yahoo Finance chart API, adjusted for splits and dividends the same way the app adjusts them, from January 2005 or the first available day. Yahoo
            Finance data is provided for personal use under Yahoo's terms; the raw downloads stay in a local cache and are never committed. The simulated returns are generated by the harness
            itself. The reference implementations are TA-Lib (BSD licence), pandas (BSD), NumPy (BSD) and SciPy (BSD). The ticker search uses the Nasdaq Trader symbol directory of US stocks and ETFs as
            republished by Datahub under the ODC public domain dedication, plus hand-picked indexes, currency pairs, futures and cryptocurrencies, each checked against Yahoo Finance. The live signal tab shows Yahoo Finance quotes through the site's own function, and real-time US quotes from Finnhub only where whoever runs the site has added a free Finnhub key; neither is stored.
          </P>
        </Section>
          </div>
        </div>
      </main>

      <SiteFooter
        links={[
          { href: '/app/', label: 'Open the app' },
          { href: '/', label: 'Overview' },
          SOURCE_LINK,
        ]}
      />
    </>
  );
}
