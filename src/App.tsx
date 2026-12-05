import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, Check, Code2, Info, Link2, RotateCw, Upload } from 'lucide-react';
import { StrategyBuilder } from './components/StrategyBuilder';
import { PriceChart } from './components/Charts';
import { Results, TradesTable } from './components/Results';
import { Optimizer } from './components/Optimizer';
import { Button, Field, Notice, Panel, Skeleton, StepHeading, TabPanel, Tabs, selectCls } from './components/ui';
import { Wordmark } from './components/Brand';
import { ThemeToggle } from './components/ThemeToggle';
import { AboutDialog } from './components/AboutDialog';
import { TickerSearch } from './components/TickerSearch';
import { Breadth } from './components/Breadth';
import { LiveMonitor } from './components/LiveMonitor';
import { BuiltBy } from './components/Credits';
import { runBacktest, type BacktestResult } from './core/engine';
import { computeStats, type Stats } from './core/metrics';
import { strategyIndicators, type Strategy } from './core/strategy';
import { placeboTest, type PlaceboResult } from './core/placebo';
import { DIALECT_LABEL, LoadError, MAX_CSV_BYTES, loadBars, loadIndex, parseOhlcvCsv, registerUpload, uploadChoices, type AssetInfo, type SymbolBars } from './lib/data';
import { INTERVALS, UNIT, barTime, isIntraday, isInterval, unitOf, yearWindow, type Interval } from './core/timeframe';
import { decodeSessionChecked, displaySymbol, encodeSession, hasSession, isUploadSymbol, type Session } from './lib/share';
import { longestLookback, strategyWords } from './lib/words';
import { PLACEBO_RUNS } from './components/PlaceboTest';
import { useTheme } from './lib/theme';
import { REPO_URL } from './lib/author';

const INITIAL = 10_000;

type Tab = 'results' | 'trades' | 'optimize' | 'breadth' | 'live';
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
/** "5,516 daily bars", "3,476 hourly bars", "40 15-minute bars". */
const barCount = (n: number, interval?: string) => plural(n, `${unitOf(interval).label.toLowerCase()} bar`);
/** What one choice of bar size means, for the radio group in step 1. */
const INTERVAL_NOTE: Record<Interval, string> = {
  '1h': 'about the last two years, live from Yahoo',
  '1d': 'the full history',
  '1wk': 'built from daily bars',
  '1mo': 'built from daily bars',
};

/** Bring the results back into view after opening a market from the breadth table. */
function jumpToTop() {
  const el = document.getElementById('results');
  el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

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
  const [breadthOpened, setBreadthOpened] = useState(false);
  const [liveOpened, setLiveOpened] = useState(false);
  /** The bar size of the uploaded file, which decides the bar sizes it can be shown at. */
  const [uploadBase, setUploadBase] = useState<string | null>(null);
  const [logScale, setLogScale] = useState(false);
  const [copied, setCopied] = useState(false);
  const [about, setAbout] = useState(false);
  const [message, setMessage] = useState<Message | null>(boot.issue);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastGood = useRef<{ symbol: string; interval: Interval } | null>(null);
  const keepError = useRef(false);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const ids = { symbol: useId(), from: useId(), to: useId(), log: useId(), loadErr: useId(), barSize: useId() };
  const { strategy, symbol, interval } = session;
  const dataKey = `${symbol}|${interval}`;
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
    loadBars(symbol, interval)
      .then((b) => {
        if (!alive) return;
        lastGood.current = { symbol, interval };
        setData({ key: `${symbol}|${interval}`, bars: b });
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
        if (back && (back.symbol !== symbol || back.interval !== interval)) {
          keepError.current = true;
          setSession((p) => (p.symbol === symbol && p.interval === interval ? { ...p, symbol: back.symbol, interval: back.interval } : p));
        }
      });
    return () => {
      alive = false;
    };
  }, [symbol, interval, reloadNonce]);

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

  const loading = !loadError && data?.key !== dataKey;
  const years = useMemo(() => {
    if (!bars) return [];
    const a = new Date(Math.floor(bars.d[0]) * 86400000).getUTCFullYear();
    const b = new Date(Math.floor(bars.d[bars.d.length - 1]) * 86400000).getUTCFullYear();
    // Uploads are limited to 150 years; this cap is a second line of defence for the two selects.
    return Array.from({ length: Math.max(0, Math.min(b - a + 1, 200)) }, (_, i) => a + i);
  }, [bars]);

  const window_ = useMemo(() => (bars ? yearWindow(bars.d, session.startYear, session.endYear) : { start: 0, end: 0 }), [bars, session.startYear, session.endYear]);
  const unit = unitOf(bars?.interval);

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
        error: `The selected years hold only ${barCount(n, dBars.interval)}, and a backtest needs at least 30. Choose a wider range or a shorter bar size in step 1.`,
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
  const lookback = useMemo(() => longestLookback(dStrategy, dBars?.interval), [dStrategy, dBars]);
  const windowBars = dWindow.end - dWindow.start;
  const setStrategy = (s: Strategy) => setSession((prev) => ({ ...prev, strategy: s }));

  const loadSymbol = (s: string) => {
    const sym = s.trim().toUpperCase().split(/\s/)[0];
    if (sym && /^(?=.*[A-Z0-9])[A-Z0-9.\-^=]{1,15}$/.test(sym)) {
      setMessage(null);
      if (sym === symbol && !isUploadSymbol(symbol)) setReloadNonce((n) => n + 1);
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
      setMessage({ tone: 'bad', title: `Could not read ${f.name}`, text: `The file is ${(f.size / 1048576).toFixed(0)} MB, more than the ${MAX_CSV_BYTES / 1048576} MB Placebo reads. Daily prices for a century fit in a few MB; for minute bars, export a shorter stretch.` });
      return;
    }
    try {
      const short = f.name.replace(/\.(csv|txt)$/i, '').replace(/[^A-Za-z0-9.\-]/g, '').toUpperCase().slice(0, 24) || 'UPLOAD';
      const b = parseOhlcvCsv(await f.text(), short, f.name);
      const key = `@${short}`;
      // The file's own bar size takes its slot: hourly for any intraday file, otherwise its own.
      const slot: Interval = isIntraday(b.interval) ? '1h' : (INTERVALS as string[]).includes(b.interval) ? (b.interval as Interval) : '1d';
      // Uploads get their own "@" key, so they never replace a bundled or live ticker, and
      // setting the data directly means a corrected file with the same name always shows.
      registerUpload(key, b);
      setUploadBase(b.interval);
      lastGood.current = { symbol: key, interval: slot };
      setData({ key: `${key}|${slot}`, bars: b });
      setLoadError(null);
      setSymbolInput('');
      setSession((p) => ({ ...p, symbol: key, interval: slot, startYear: null, endYear: null }));
      const look = longestLookback(strategy, b.interval);
      const u = unitOf(b.interval);
      setMessage({
        tone: (look && look.bars >= b.d.length) || b.notes.length ? 'warn' : 'good',
        title: `Loaded ${f.name}`,
        text: `Read as ${DIALECT_LABEL[b.dialect]}: ${barCount(b.d.length, b.interval)} from ${barTime(b.d[0], b.interval)} to ${barTime(b.d[b.d.length - 1], b.interval)}.${b.notes.map((n) => ` ${n}.`).join('')} The file stays in this tab and is not part of the share link.${
          look && look.bars >= b.d.length ? ` The current rules need ${plural(look.bars, u.one, u.many)} of history for ${look.words}, so they cannot trigger on a file this short.` : ''
        }`,
      });
    } catch (err) {
      setMessage({
        tone: 'bad',
        title: `Could not read ${f.name}`,
        text: `${(err as Error).message}. Placebo reads exports from Yahoo Finance, TradingView, Stooq, MetaTrader, Binance and most brokers: a header row naming at least Date and Close columns, or a headerless file in date, open, high, low, close order, one row per bar.`,
      });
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
              Search for a stock, ETF, index, currency pair, future or cryptocurrency, then choose the bar size and years. The 24 bundled tickers load instantly; anything else
              comes live from Yahoo Finance.
            </StepHeading>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                loadSymbol(symbolInput);
              }}
            >
              <div className="flex-1">
                <Field label="Ticker or company" htmlFor={ids.symbol}>
                  <TickerSearch
                    id={ids.symbol}
                    value={symbolInput}
                    onChange={setSymbolInput}
                    onPick={(sym) => loadSymbol(sym)}
                    describedBy={loadError ? ids.loadErr : undefined}
                  />
                </Field>
              </div>
              <Button type="submit" variant="primary" disabled={loading && symbolInput.trim().toUpperCase() === symbol} aria-describedby={loadError ? ids.loadErr : undefined}>
                {loading && symbolInput.trim().toUpperCase() === symbol ? 'Loading…' : 'Load'}
              </Button>
            </form>
            <fieldset className="mt-3" aria-describedby={ids.barSize}>
              <legend className="mb-1 text-sm font-medium text-ink-2">Bar size</legend>
              <div className="grid grid-cols-4 gap-0.5 rounded-md border border-edge bg-surface p-0.5">
                {INTERVALS.map((i) => {
                  const allowed = !isUploadSymbol(symbol) || !uploadBase || uploadChoices(uploadBase).includes(i);
                  const checked = interval === i;
                  return (
                    <label
                      key={i}
                      className={`flex min-h-8 items-center justify-center rounded text-sm font-medium transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-focus has-[:focus-visible]:outline ${
                        checked ? 'bg-accent text-accent-ink' : allowed ? 'cursor-pointer text-ink hover:bg-surface-2' : 'cursor-not-allowed text-ink-2 line-through'
                      }`}
                    >
                      <input
                        type="radio"
                        name="bar-size"
                        value={i}
                        className="sr-only"
                        checked={checked}
                        disabled={!allowed}
                        onChange={() => {
                          setMessage(null);
                          setSession((p) => ({ ...p, interval: i }));
                        }}
                      />
                      {i === '1h' && uploadBase && isUploadSymbol(symbol) && isIntraday(uploadBase) && uploadBase !== '1h' ? unitOf(uploadBase).label : UNIT[i].label}
                    </label>
                  );
                })}
              </div>
              <p id={ids.barSize} className="mt-1 text-sm text-ink-2">
                {isUploadSymbol(symbol)
                  ? `Bars from the uploaded file${uploadBase && uploadBase !== interval && !(interval === '1h' && isIntraday(uploadBase)) ? `, combined into ${UNIT[interval].many}` : ''}. Bars can be made longer than the file's, never shorter.`
                  : `${UNIT[interval].label} bars: ${INTERVAL_NOTE[interval]}. Rules count bars, so a 20-bar average means 20 ${UNIT[interval].many}.`}
              </p>
            </fieldset>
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
              <span className="text-sm text-ink-2">A price file at any bar size from Yahoo, TradingView, Stooq, MetaTrader, Binance or your broker.</span>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values"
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
                    Uploaded file <span className="font-mono text-ink">{bars.uploaded.fileName}</span>: {barCount(window_.end - window_.start, bars.interval)} from {barTime(bars.d[window_.start], bars.interval)} to{' '}
                    {barTime(bars.d[window_.end - 1], bars.interval)}, with prices used exactly as they appear in the file.
                  </>
                ) : bars ? (
                  <>
                    <span className="font-mono text-ink">{bars.symbol}</span> {asset?.n ?? bars.name}: {barCount(window_.end - window_.start, bars.interval)} from {barTime(bars.d[window_.start], bars.interval)} to{' '}
                    {barTime(bars.d[window_.end - 1], bars.interval)}
                    {isIntraday(bars.interval)
                      ? ', in the exchange’s local time, adjusted for splits but not for dividends.'
                      : bars.interval === '1wk' || bars.interval === '1mo'
                        ? `, built from daily prices adjusted for splits and dividends. Each bar is dated by its first trading day.`
                        : ', adjusted for splits and dividends.'}
                  </>
                ) : null}
              </p>
            </div>
          </section>

          <section aria-labelledby="step-2">
            <StepHeading n={2} id="step-2" title="Write the rules">
              Start from a template or build your own. Signals are read on each bar's close and filled at the next bar's open.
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
            <p className="text-sm leading-6 text-ink">{strategyWords(strategy, label, bars?.interval)}</p>
          </div>

          {run?.ok && lookback && windowBars <= lookback.bars && (
            <Notice tone="warn" title="Not enough history for these rules" className="mb-4">
              The rules use {lookback.words}, which needs {plural(lookback.bars, unit.one, unit.many)} of prices before it has a value, but the selected range holds only{' '}
              {plural(windowBars, unit.one, unit.many)}. They can never trigger here, so choose a wider range or a shorter bar size in step 1, or shorter periods in step 2.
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
                    if (t === 'breadth') setBreadthOpened(true);
                    if (t === 'live') setLiveOpened(true);
                  }}
                  items={[
                    { key: 'results', label: 'Performance' },
                    { key: 'trades', label: `Trades${run?.ok ? ` (${run.result.trades.length})` : ''}` },
                    { key: 'optimize', label: 'Optimize and validate' },
                    { key: 'breadth', label: 'Across markets' },
                    { key: 'live', label: 'Live signal' },
                  ]}
                />
              </div>
              {run && !run.ok && (
                <Notice tone="bad" title="This backtest cannot run" role="alert">
                  {run.error}
                </Notice>
              )}
              {run?.ok && (tab === 'results' || tab === 'trades') && (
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
              {/* Breadth runs in a worker and keeps its last result while other tabs are open. */}
              {(breadthOpened || tab === 'breadth') && (
                <TabPanel idPrefix="results" tab="breadth" hidden={tab !== 'breadth'}>
                  <Breadth
                    strategy={dStrategy}
                    interval={interval}
                    startYear={session.startYear}
                    endYear={session.endYear}
                    onOpen={(sym) => {
                      setSymbolInput(sym);
                      loadSymbol(sym);
                      setTab('results');
                      jumpToTop();
                    }}
                  />
                </TabPanel>
              )}
              {/* The monitor keeps checking once opened, so alerts keep working while other tabs are open. */}
              {(liveOpened || tab === 'live') && (
                <TabPanel idPrefix="results" tab="live" hidden={tab !== 'live'}>
                  <LiveMonitor
                    strategy={dStrategy}
                    symbol={dBars.uploaded ? symbol : dBars.symbol}
                    interval={isInterval(dBars.interval ?? '1d') ? ((dBars.interval ?? '1d') as Interval) : interval}
                    startYear={session.startYear}
                    endYear={session.endYear}
                    fallback={dBars}
                    onOpen={(sym) => {
                      setSymbolInput(sym);
                      loadSymbol(sym);
                      jumpToTop();
                    }}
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
