import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, Check, Code2, Info, Link2, RotateCw, Upload } from 'lucide-react';
import { StrategyBuilder } from './components/StrategyBuilder';
import { PriceChart } from './components/Charts';
import { Results, TradesTable } from './components/Results';
import { Optimizer } from './components/Optimizer';
import { Button, Field, Notice, Panel, Skeleton, StepHeading, TabPanel, Tabs, inputCls, selectCls } from './components/ui';
import { Wordmark } from './components/Brand';
import { ThemeToggle } from './components/ThemeToggle';
import { AboutDialog } from './components/AboutDialog';
import { BuiltBy } from './components/Credits';
import { runBacktest, type BacktestResult } from './core/engine';
import { computeStats, type Stats } from './core/metrics';
import { strategyIndicators, type Strategy } from './core/strategy';
import { placeboTest, type PlaceboResult } from './core/placebo';
import { LoadError, MAX_CSV_BYTES, loadBars, loadIndex, parseOhlcvCsv, registerUpload, type AssetInfo, type SymbolBars } from './lib/data';
import { decodeSessionChecked, displaySymbol, encodeSession, hasSession, isUploadSymbol, type Session } from './lib/share';
import { longestLookback, strategyWords } from './lib/words';
import { PLACEBO_RUNS } from './components/PlaceboTest';
import { dayISO } from './lib/format';
import { useTheme } from './lib/theme';
import { REPO_URL } from './lib/author';

const INITIAL = 10_000;

type Tab = 'results' | 'trades' | 'optimize';
type RunState = { ok: true; result: BacktestResult; stats: Stats } | { ok: false; error: string };
type Message = { tone: 'good' | 'warn' | 'bad' | 'info'; title: string; text: string };

/** Read the session from the hash, or from the query string of very old links, but only when it holds a strategy. */
function initialSession() {
  const { hash, search } = window.location;
  if (hasSession(hash)) return decodeSessionChecked(hash);
  if (hasSession(search)) return decodeSessionChecked(search);
  return decodeSessionChecked(hash);
}

/** Returns `value` once it has stopped changing for `ms`, so bursts of edits cause one recompute. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms, settled]);
  return settled;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function jumpTo(e: React.MouseEvent, id: string) {
  e.preventDefault();
  const el = document.getElementById(id);
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

export default function App() {
  const { theme } = useTheme();
  const [boot] = useState(initialSession);
  const [session, setSession] = useState<Session>(boot.session);
  const [symbolInput, setSymbolInput] = useState(isUploadSymbol(boot.session.symbol) ? '' : boot.session.symbol);
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [data, setData] = useState<{ key: string; bars: SymbolBars } | null>(null);
  const [loadError, setLoadError] = useState<{ symbol: string; text: string; retry: boolean } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [tab, setTab] = useState<Tab>('results');
  const [optimizerOpened, setOptimizerOpened] = useState(false);
  const [logScale, setLogScale] = useState(false);
  const [copied, setCopied] = useState(false);
  const [about, setAbout] = useState(false);
  const [message, setMessage] = useState<Message | null>(boot.issue);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastGood = useRef<string | null>(null);
  const keepError = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const ids = { symbol: useId(), from: useId(), to: useId(), log: useId(), loadErr: useId() };
  const { strategy, symbol } = session;
  const bars = data?.bars ?? null;
  const label = bars ? bars.symbol : displaySymbol(symbol);

  useEffect(() => {
    loadIndex()
      .then((i) => setAssets(i.assets))
      .catch(() => {});
  }, []);

  useEffect(() => {
    // A failed load falls back to the last market that loaded; keep its error on screen meanwhile.
    if (keepError.current) keepError.current = false;
    else setLoadError(null);
    let alive = true;
    loadBars(symbol)
      .then((b) => {
        if (!alive) return;
        lastGood.current = symbol;
        setData({ key: symbol, bars: b });
      })
      .catch((e: Error) => {
        if (!alive || e.name === 'AbortError') return;
        setLoadError({
          symbol,
          text: e instanceof LoadError ? e.message : `Something went wrong while loading ${displaySymbol(symbol)}. Press Retry.`,
          retry: e instanceof LoadError ? e.retry : true,
        });
        // Step 1, the rules, the results and Copy link should all describe what is on screen.
        const back = lastGood.current;
        if (back && back !== symbol) {
          keepError.current = true;
          setSession((p) => (p.symbol === symbol ? { ...p, symbol: back } : p));
        }
      });
    return () => {
      alive = false;
    };
  }, [symbol, reloadNonce]);

  useEffect(() => {
    const h = '#' + encodeSession(session);
    if (window.location.hash !== h || window.location.search) history.replaceState(null, '', window.location.pathname + h);
  }, [session]);

  // A shared link pasted into this tab only changes the hash, so follow it here.
  useEffect(() => {
    const onNav = () => {
      const h = window.location.hash;
      if (!hasSession(h) || h === '#' + encodeSession(sessionRef.current)) return;
      const next = decodeSessionChecked(h);
      setSession(next.session);
      setSymbolInput(isUploadSymbol(next.session.symbol) ? '' : next.session.symbol);
      setMessage(next.issue ?? { tone: 'info', title: 'Opened the link', text: `The rules, market and years now come from the link you opened.` });
    };
    window.addEventListener('hashchange', onNav);
    window.addEventListener('popstate', onNav);
    return () => {
      window.removeEventListener('hashchange', onNav);
      window.removeEventListener('popstate', onNav);
    };
  }, []);

  const loading = !loadError && data?.key !== symbol;
  const years = useMemo(() => {
    if (!bars) return [];
    const a = new Date(bars.d[0] * 86400000).getUTCFullYear();
    const b = new Date(bars.d[bars.d.length - 1] * 86400000).getUTCFullYear();
    // Uploads are limited to 150 years; this cap is a second line of defence for the two selects.
    return Array.from({ length: Math.max(0, Math.min(b - a + 1, 200)) }, (_, i) => a + i);
  }, [bars]);

  const window_ = useMemo(() => {
    if (!bars) return { start: 0, end: 0 };
    const yearOf = (i: number) => new Date(bars.d[i] * 86400000).getUTCFullYear();
    let start = 0;
    let end = bars.d.length;
    if (session.startYear) while (start < end - 1 && yearOf(start) < session.startYear) start++;
    if (session.endYear) while (end > start + 1 && yearOf(end - 1) > session.endYear) end--;
    return { start, end };
  }, [bars, session.startYear, session.endYear]);

  // The engine only sees the rules, not the name, so typing a name never re-runs anything.
  // Rule edits settle for 150 ms and then render as a deferred update, so typing stays responsive.
  const engineKey = JSON.stringify({ ...strategy, name: '' });
  const engineStrategy = useMemo(() => strategy, [engineKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const settled = useDebounced(engineStrategy, 150);
  const dStrategy = useDeferredValue(settled);
  const dWindow = useDeferredValue(window_);
  const dBars = useDeferredValue(bars);
  const stale = dStrategy !== engineStrategy || dWindow !== window_ || dBars !== bars;

  const run = useMemo((): RunState | null => {
    if (!dBars) return null;
    const n = dWindow.end - dWindow.start;
    if (n < 30)
      return {
        ok: false,
        error: `The selected years hold only ${plural(n, 'trading day')}, and a backtest needs at least 30. Choose a wider range in step 1.`,
      };
    try {
      const result = runBacktest(dBars, dStrategy, { start: dWindow.start, end: dWindow.end, initialCapital: INITIAL });
      return { ok: true, result, stats: computeStats(result, dBars.d) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [dBars, dStrategy, dWindow]);

  // Runs once per backtest: theme changes, renames and tab switches reuse it.
  const placebo = useMemo((): PlaceboResult | null => (run?.ok && dBars ? placeboTest(dBars, run.result, dStrategy, { runs: PLACEBO_RUNS, seed: 42 }) : null), [run, dBars, dStrategy]);

  const indicators = useMemo(() => strategyIndicators(dStrategy), [dStrategy]);
  const lookback = useMemo(() => longestLookback(dStrategy), [dStrategy]);
  const windowBars = dWindow.end - dWindow.start;
  const setStrategy = (s: Strategy) => setSession((prev) => ({ ...prev, strategy: s }));

  const loadSymbol = (s: string) => {
    const sym = s.trim().toUpperCase().split(/\s/)[0];
    if (sym && /^(?=.*[A-Z0-9])[A-Z0-9.\-^=]{1,15}$/.test(sym)) {
      setMessage(null);
      if (sym === symbol) setReloadNonce((n) => n + 1);
      else setSession((prev) => ({ ...prev, symbol: sym }));
    } else setMessage({ tone: 'bad', title: 'That ticker does not look right', text: 'Use letters, digits, dots, dashes, ^ or =, up to 15 characters, for example SPY, BRK-B or ^GSPC.' });
  };

  const retry = () => {
    if (!loadError) return;
    setSymbolInput(isUploadSymbol(loadError.symbol) ? '' : loadError.symbol);
    loadSymbol(loadError.symbol);
  };

  const share = async () => {
    // Built from the session, not the address bar, so it always matches what is on screen.
    const url = `${window.location.origin}${window.location.pathname}#${encodeSession(session)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setMessage(
        isUploadSymbol(symbol)
          ? { tone: 'info', title: 'Link copied without the data', text: 'The link holds the rules and years, but not your uploaded file. Whoever opens it will be asked to upload the same file.' }
          : null,
      );
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setMessage({ tone: 'info', title: 'Copy the link from the address bar', text: 'Your browser did not allow copying to the clipboard. The address bar already holds the full strategy, so copying it from there works the same.' });
    }
  };

  const onUpload = async (f: File) => {
    if (f.size > MAX_CSV_BYTES) {
      setMessage({ tone: 'bad', title: `Could not read ${f.name}`, text: `The file is ${(f.size / 1048576).toFixed(0)} MB. Daily prices for a century fit in a few MB, so this is probably not a daily price file.` });
      return;
    }
    try {
      const short = f.name.replace(/\.(csv|txt)$/i, '').replace(/[^A-Za-z0-9.\-]/g, '').toUpperCase().slice(0, 24) || 'UPLOAD';
      const b = parseOhlcvCsv(await f.text(), short, f.name);
      const key = `@${short}`;
      // Uploads get their own "@" key, so they never replace a bundled or live ticker, and
      // setting the data directly means a corrected file with the same name always shows.
      registerUpload(key, b);
      lastGood.current = key;
      setData({ key, bars: b });
      setLoadError(null);
      setSymbolInput('');
      setSession((p) => ({ ...p, symbol: key, startYear: null, endYear: null }));
      const look = longestLookback(strategy);
      setMessage({
        tone: look && look.bars >= b.d.length ? 'warn' : 'good',
        title: `Loaded ${f.name}`,
        text: `${plural(b.d.length, 'daily bar')} from ${dayISO(b.d[0])} to ${dayISO(b.d[b.d.length - 1])}. The file stays in this tab and is not part of the share link.${
          look && look.bars >= b.d.length ? ` The current rules need ${look.bars} days of history for ${look.words}, so they cannot trigger on a file this short.` : ''
        }`,
      });
    } catch (err) {
      setMessage({ tone: 'bad', title: `Could not read ${f.name}`, text: `${(err as Error).message}. The file needs a header row with at least Date and Close columns, one row per day.` });
    }
  };

  const asset = bars && !bars.uploaded ? assets.find((a) => a.s === bars.symbol) : undefined;
  const fromYears = years.filter((y) => session.endYear == null || y <= session.endYear);
  const toYears = years.filter((y) => session.startYear == null || y >= session.startYear);

  return (
    <>
      {/* The URL hash holds the strategy, so in-page jumps move focus without touching it. */}
      <a href="#main" className="skip-link" onClick={(e) => jumpTo(e, 'main')}>
        Skip to the backtester
      </a>
      <a href="#results" className="skip-link" onClick={(e) => jumpTo(e, 'results')}>
        Skip to the results
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-bg">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-1 px-2.5 min-[360px]:gap-2 sm:gap-3 sm:px-4">
          <Wordmark href="/" caption="Backtester" />
          <div className="flex-1" />
          <Button size="sm" variant="secondary" onClick={share} aria-label={copied ? 'Link copied' : 'Copy link'} title="Copy a link that reopens this exact backtest">
            {copied ? <Check size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}
            <span className="hidden sm:inline">{copied ? 'Link copied' : 'Copy link'}</span>
          </Button>
          <ThemeToggle />
          <Button size="sm" variant="ghost" onClick={() => setAbout(true)} aria-haspopup="dialog" aria-label="About Placebo">
            <Info size={15} aria-hidden="true" />
            <span className="hidden md:inline">About</span>
          </Button>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="hidden min-h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-ink-2 hover:bg-surface-2 hover:text-ink md:inline-flex">
            <Code2 size={15} aria-hidden="true" /> Source
          </a>
        </div>
      </header>
      <p className="sr-only" role="status" aria-live="polite">
        {copied ? 'Link copied to the clipboard.' : ''}
      </p>

      <main id="main" tabIndex={-1} className="mx-auto grid max-w-[1600px] grid-cols-1 gap-x-8 gap-y-8 px-3 py-6 sm:px-4 lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)]">
        <h1 className="sr-only">Placebo backtester</h1>
        <div className="scroll-thin min-w-0 space-y-8 lg:sticky lg:top-[57px] lg:max-h-[calc(100dvh-57px)] lg:self-start lg:overflow-y-auto lg:pb-8 lg:pr-3">
          <section aria-labelledby="step-1">
            <StepHeading n={1} id="step-1" title="Choose the market">
              Pick a ticker and a date range. The 24 bundled tickers load instantly; any other Yahoo Finance symbol is fetched live.
            </StepHeading>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                loadSymbol(symbolInput);
              }}
            >
              <div className="flex-1">
              <Field label="Ticker" htmlFor={ids.symbol}>
                <input
                  id={ids.symbol}
                  list="symbols"
                  className={`${inputCls} font-mono uppercase`}
                  value={symbolInput}
                  onChange={(e) => setSymbolInput(e.target.value)}
                  placeholder="SPY"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
              </Field>
              </div>
              <Button type="submit" variant="primary" disabled={loading && symbolInput.trim().toUpperCase() === symbol} aria-describedby={loadError ? ids.loadErr : undefined}>
                {loading && symbolInput.trim().toUpperCase() === symbol ? 'Loading…' : 'Load'}
              </Button>
              <datalist id="symbols">
                {assets.map((a) => (
                  <option key={a.s} value={a.s}>
                    {a.n}
                  </option>
                ))}
              </datalist>
            </form>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Field label="From" htmlFor={ids.from}>
                <select
                  id={ids.from}
                  className={selectCls}
                  disabled={!years.length}
                  value={session.startYear ?? ''}
                  onChange={(e) => setSession((p) => ({ ...p, startYear: e.target.value ? +e.target.value : null }))}
                >
                  <option value="">First available</option>
                  {fromYears.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </Field>
              <Field label="To" htmlFor={ids.to}>
                <select
                  id={ids.to}
                  className={selectCls}
                  disabled={!years.length}
                  value={session.endYear ?? ''}
                  onChange={(e) => setSession((p) => ({ ...p, endYear: e.target.value ? +e.target.value : null }))}
                >
                  <option value="">Latest</option>
                  {toYears.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button size="sm" onClick={() => fileRef.current?.click()}>
                <Upload size={14} aria-hidden="true" /> Upload a CSV
              </Button>
              <span className="text-sm text-ink-2">A daily price file (date, open, high, low, close, volume) from your broker, TradingView or Stooq.</span>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void onUpload(f);
              }}
            />
            <div aria-live="polite">
              {loadError && (
                <Notice
                  tone="bad"
                  title={`Could not load ${displaySymbol(loadError.symbol)}`}
                  className="mt-3"
                  action={
                    loadError.retry ? (
                      <Button size="sm" onClick={retry}>
                        <RotateCw size={14} aria-hidden="true" /> Retry
                      </Button>
                    ) : undefined
                  }
                >
                  <span id={ids.loadErr}>
                    {loadError.text}
                    {bars && data?.key !== loadError.symbol ? ` The page still shows ${bars.uploaded ? bars.uploaded.fileName : bars.symbol}.` : ''}
                  </span>
                </Notice>
              )}
              <p className="mt-3 border-t border-line pt-2 text-sm text-ink-2">
                {loading ? (
                  <>Loading {displaySymbol(symbol)}…</>
                ) : bars?.uploaded ? (
                  <>
                    Uploaded file <span className="font-mono text-ink">{bars.uploaded.fileName}</span>: {plural(window_.end - window_.start, 'daily bar')} from {dayISO(bars.d[window_.start])} to {dayISO(bars.d[window_.end - 1])}, with prices
                    used exactly as they appear in the file.
                  </>
                ) : bars ? (
                  <>
                    <span className="font-mono text-ink">{bars.symbol}</span> {asset?.n ?? bars.name}: {plural(window_.end - window_.start, 'daily bar')} from {dayISO(bars.d[window_.start])} to{' '}
                    {dayISO(bars.d[window_.end - 1])}, adjusted for splits and dividends.
                  </>
                ) : null}
              </p>
            </div>
          </section>

          <section aria-labelledby="step-2">
            <StepHeading n={2} id="step-2" title="Write the rules">
              Start from a template or build your own. Signals are read on each day's close and filled at the next open.
            </StepHeading>
            <StrategyBuilder strategy={strategy} onChange={setStrategy} onMessage={setMessage} />
            <a href="#step-3" onClick={(e) => jumpTo(e, 'results')} className="mt-4 flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-edge text-sm font-medium text-ink hover:bg-surface-2 lg:hidden">
              <ArrowDown size={15} aria-hidden="true" /> See the results
            </a>
          </section>
        </div>

        <section aria-labelledby="step-3" className="min-w-0 scroll-mt-16" id="results">
          <StepHeading n={3} id="step-3" title="Read the results">
            Results update as you edit. Start with the summary and the placebo test, then check whether the settings survive out-of-sample on the Optimize tab.
          </StepHeading>

          <div aria-live="assertive" aria-atomic="true">
            {message && (
              <Notice
                tone={message.tone}
                title={message.title}
                className="mb-4"
                action={
                  <Button size="sm" variant="ghost" onClick={() => setMessage(null)} aria-label={`Dismiss: ${message.title}`}>
                    Dismiss
                  </Button>
                }
              >
                {message.text}
              </Notice>
            )}
          </div>

          <div className="mb-4 border-l-2 border-accent bg-surface py-2.5 pl-4 pr-3">
            <h3 className="mb-0.5 text-sm font-semibold text-ink-2">The rules in plain words</h3>
            <p className="text-sm leading-6 text-ink">{strategyWords(strategy, label)}</p>
          </div>

          {run?.ok && lookback && windowBars <= lookback.bars && (
            <Notice tone="warn" title="Not enough history for these rules" className="mb-4">
              The rules use {lookback.words}, which needs {plural(lookback.bars, 'day')} of prices before it has a value, but the selected range holds only {plural(windowBars, 'day')}. They can never
              trigger here, so choose a wider range in step 1 or shorter periods in step 2.
            </Notice>
          )}

          {!bars && loadError && <p className="text-sm text-ink-2">Results will appear here once market data has loaded. Step 1 explains what went wrong.</p>}

          {!bars && !loadError && (
            <div aria-busy="true" aria-label={`Loading ${symbol}`} className="space-y-4">
              <Panel title={<Skeleton className="h-5 w-48" />}>
                <Skeleton className="h-[300px] sm:h-[420px]" />
              </Panel>
              <Skeleton className="h-10" />
              <Skeleton className="h-48" />
            </div>
          )}

          {bars && dBars && (
            <div aria-busy={stale || loading} className={`space-y-4 transition-opacity duration-150 ${stale || loading ? 'opacity-60' : ''}`}>
              <Panel
                title={
                  <span>
                    <span className="font-mono">{dBars.symbol}</span> <span className="font-normal text-ink-2">{dBars.name}</span>
                  </span>
                }
                right={
                  <label htmlFor={ids.log} className="flex min-h-6 items-center gap-2 text-sm text-ink-2">
                    <input id={ids.log} type="checkbox" checked={logScale} onChange={(e) => setLogScale(e.target.checked)} /> Log scale
                  </label>
                }
              >
                <PriceChart bars={dBars} start={dWindow.start} end={dWindow.end} indicators={indicators} result={run?.ok ? run.result : null} logScale={logScale} theme={theme} />
              </Panel>

              <div className="sticky top-14 z-30 bg-bg pt-1 lg:static lg:pt-0">
                <Tabs<Tab>
                  label="Result views"
                  idPrefix="results"
                  value={tab}
                  onChange={(t) => {
                    setTab(t);
                    if (t === 'optimize') setOptimizerOpened(true);
                  }}
                  items={[
                    { key: 'results', label: 'Performance' },
                    { key: 'trades', label: `Trades${run?.ok ? ` (${run.result.trades.length})` : ''}` },
                    { key: 'optimize', label: 'Optimize and validate' },
                  ]}
                />
              </div>
              {run && !run.ok && (
                <Notice tone="bad" title="This backtest cannot run" role="alert">
                  {run.error}
                </Notice>
              )}
              {run?.ok && tab !== 'optimize' && (
                <TabPanel idPrefix="results" tab={tab}>
                  {tab === 'results' && (
                    <Results bars={dBars} result={run.result} stats={run.stats} initial={INITIAL} strategy={dStrategy} placebo={placebo} theme={theme} label={dBars.uploaded ? dBars.uploaded.fileName : dBars.symbol} />
                  )}
                  {tab === 'trades' && <TradesTable bars={dBars} result={run.result} />}
                </TabPanel>
              )}
              {/* The optimizer stays mounted once opened, so its ranges and last sweep survive tab switches. */}
              {run?.ok && (optimizerOpened || tab === 'optimize') && (
                <TabPanel idPrefix="results" tab="optimize" hidden={tab !== 'optimize'}>
                  <Optimizer
                    bars={dBars}
                    strategy={dStrategy}
                    start={dWindow.start}
                    end={dWindow.end}
                    onApply={(s) => setStrategy({ ...s, name: sessionRef.current.strategy.name })}
                    theme={theme}
                  />
                </TabPanel>
              )}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto max-w-[1600px] space-y-2 px-3 py-6 text-sm text-ink-2 sm:px-4">
          <BuiltBy />
          <p>
            Placebo is an educational tool, not investment advice. Backtests are hypothetical, past performance does not predict future results, and market data comes from Yahoo Finance as is.{' '}
            <a className="link" href="/validation/">
              How the numbers were checked
            </a>
            .
          </p>
        </div>
      </footer>
      <AboutDialog open={about} onClose={() => setAbout(false)} />
    </>
  );
}
