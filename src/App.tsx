import React, { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { PriceChart } from './components/Charts';
import { StatisticsView, TradesTable } from './components/Results';
import { Optimizer } from './components/Optimizer';
import { Button, Figure, Notice, Popover, Skeleton, TabPanel, Tabs, Toast } from './components/ui';
import { Wordmark } from './components/Brand';
import { ThemeToggle } from './components/ThemeToggle';
import { AboutDialog } from './components/AboutDialog';
import { TickerSearch } from './components/TickerSearch';
import { Breadth } from './components/Breadth';
import { LiveMonitor } from './components/LiveMonitor';
import { SiteFooter, SOURCE_LINK } from './components/Credits';
import { NumberToken, Protocol } from './components/Protocol';
import { VerdictView } from './components/Verdict';
import { runBacktest, type BacktestResult } from './core/engine';
import { computeStats, type Stats } from './core/metrics';
import { TEMPLATES, strategyIndicators, type Strategy } from './core/strategy';
import { placeboTest, type PlaceboResult } from './core/placebo';
import { DIALECT_LABEL, LoadError, MAX_CSV_BYTES, loadBars, loadIndex, parseOhlcvCsv, registerUpload, uploadChoices, type AssetInfo, type SymbolBars } from './lib/data';
import { INTERVALS, UNIT, barTime, isIntraday, isInterval, unitOf, yearWindow, type Interval } from './core/timeframe';
import { decodeSessionChecked, displaySymbol, encodeSession, hasSession, isUploadSymbol, type Session } from './lib/share';
import { longestLookback } from './lib/words';
import { LIMITS } from './lib/validate';
import { PLACEBO_RUNS } from './components/PlaceboTest';
import { useTheme } from './lib/theme';
import { REPO_URL } from './lib/author';

const INITIAL = 10_000;

type Tab = 'verdict' | 'price' | 'stats' | 'trades' | 'optimize' | 'breadth' | 'live';
type RunState = { ok: true; result: BacktestResult; stats: Stats } | { ok: false; error: string };
type Message = { tone: 'good' | 'warn' | 'bad' | 'info'; title: string; text: string };

/** Read the session from the hash, or from the query string of very old links, but only when it holds a strategy. */
function initialSession() {
  const { hash, search } = window.location;
  if (hasSession(hash)) return decodeSessionChecked(hash);
  if (hasSession(search)) return decodeSessionChecked(search);
  // A fresh visit opens on the worked example from the home page, so the first screen has a verdict to read.
  const fresh = decodeSessionChecked(hash);
  if (fresh.issue) return fresh;
  return { ...fresh, session: { ...fresh.session, strategy: structuredClone(OPENING.strategy) } };
}

const OPENING = TEMPLATES.find((t) => t.key === 'rsi-reversion') ?? TEMPLATES[0];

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
/** What one choice of bar size means. */
const INTERVAL_NOTE: Record<Interval, string> = {
  '1h': 'Hourly bars cover about the last two years and come live from Yahoo.',
  '1d': 'Daily bars cover the full history.',
  '1wk': 'Weekly bars are built from daily prices.',
  '1mo': 'Monthly bars are built from daily prices.',
};

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function jumpTo(e: React.MouseEvent, id: string) {
  e.preventDefault();
  const el = document.getElementById(id);
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
}

/** The market token in the first sentence: opens a small search popover. */
function MarketToken({
  label,
  value,
  onChange,
  onLoad,
  onUpload,
  loading,
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onLoad: (s: string) => void;
  onUpload: () => void;
  loading: boolean;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const load = (s: string) => {
    setOpen(false);
    btn.current?.focus();
    onLoad(s);
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="token"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Market: ${label}. Change`}
        aria-describedby={describedBy}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      <Popover anchor={btn} open={open} onClose={close} label="Choose the market" width={360}>
        <form
          className="px-4 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            load(value);
          }}
        >
          <label htmlFor={id} className="mb-1 block text-sm text-ink-3">
            Ticker or company
          </label>
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <TickerSearch id={id} value={value} onChange={onChange} onPick={load} inline />
            </div>
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? 'Loading' : 'Load'}
            </Button>
          </div>
          <p className="mt-3 text-sm text-ink-3">
            Stocks, ETFs, indices, currencies, futures and crypto. The 24 bundled tickers load at once; anything else comes live from Yahoo Finance.
          </p>
          <p className="mt-3 border-t border-rule pt-3 text-sm">
            <button
              type="button"
              className="link min-h-6"
              onClick={() => {
                setOpen(false);
                onUpload();
              }}
            >
              Upload a price file instead
            </button>
          </p>
        </form>
      </Popover>
    </>
  );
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
  const [tab, setTab] = useState<Tab>('verdict');
  const [opened, setOpened] = useState<Partial<Record<Tab, boolean>>>({});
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
  const ids = { loadErr: useId(), log: useId(), name: useId(), nameM: useId() };
  const { strategy, symbol, interval } = session;
  const dataKey = `${symbol}|${interval}`;
  const bars = data?.bars ?? null;
  const label = bars ? (bars.uploaded ? bars.uploaded.fileName : bars.symbol) : displaySymbol(symbol);
  const short = bars ? bars.symbol : displaySymbol(symbol);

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
        // The rule, the results and Copy link should all describe what is on screen.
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
      setMessage(next.issue ?? { tone: 'info', title: 'Opened the link', text: `The rule, market and years now come from the link you opened.` });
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
        error: `The selected years hold only ${barCount(n, dBars.interval)}, and a backtest needs at least 30. Choose a wider range of years or shorter bars.`,
      };
    try {
      const result = runBacktest(dBars, dStrategy, { start: dWindow.start, end: dWindow.end, initialCapital: INITIAL });
      return { ok: true, result, stats: computeStats(result, dBars.d) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [dBars, dStrategy, dWindow]);

  // Runs once per backtest: theme changes, renames and tab switches reuse it. Recording each run's
  // path draws no extra random numbers, so the answer is the same as without it.
  const placebo = useMemo(
    (): PlaceboResult | null => (run?.ok && dBars ? placeboTest(dBars, run.result, dStrategy, { runs: PLACEBO_RUNS, seed: 42, record: { trades: 0 } }) : null),
    [run, dBars, dStrategy],
  );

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
          ? { tone: 'info', title: 'Link copied without the data', text: 'The link holds the rule and the years, but not your uploaded file. Whoever opens it will be asked to upload the same file.' }
          : null,
      );
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setMessage({ tone: 'info', title: 'Copy the link from the address bar', text: 'Your browser did not allow copying to the clipboard. The address bar already holds the whole rule, so copying it from there works the same.' });
    }
  };

  const onUpload = async (f: File) => {
    if (f.size > MAX_CSV_BYTES) {
      setMessage({ tone: 'bad', title: `Could not read ${f.name}`, text: `The file is ${(f.size / 1048576).toFixed(0)} MB, more than the ${MAX_CSV_BYTES / 1048576} MB Placebo reads. Daily prices for a century fit in a few MB; for minute bars, export a shorter stretch.` });
      return;
    }
    try {
      const shortName = f.name.replace(/\.(csv|txt)$/i, '').replace(/[^A-Za-z0-9.\-]/g, '').toUpperCase().slice(0, 24) || 'UPLOAD';
      const b = parseOhlcvCsv(await f.text(), shortName, f.name);
      const key = `@${shortName}`;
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
          look && look.bars >= b.d.length ? ` The current rule needs ${plural(look.bars, u.one, u.many)} of history for ${look.words}, so it cannot trigger on a file this short.` : ''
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

  const openTab = (t: Tab) => {
    setTab(t);
    setOpened((o) => (o[t] ? o : { ...o, [t]: true }));
  };
  const openMarket = (sym: string) => {
    setSymbolInput(sym);
    loadSymbol(sym);
    openTab('verdict');
    document.getElementById('main')?.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  };

  const asset = bars && !bars.uploaded ? assets.find((a) => a.s === bars.symbol) : undefined;
  const firstYear = years[0];
  const lastYear = years[years.length - 1];
  const fromYears = years.filter((y) => y !== firstYear && (session.endYear == null || y <= session.endYear));
  const toYears = years.filter((y) => y !== lastYear && (session.startYear == null || y >= session.startYear));
  const upload = isUploadSymbol(symbol);

  const nameInput = (id: string, cls: string) => (
    <>
      <label htmlFor={id} className="sr-only">
        Name of the rule
      </label>
      <input
        id={id}
        value={strategy.name}
        maxLength={80}
        onChange={(e) => setStrategy({ ...strategy, name: e.target.value })}
        className={`min-w-0 max-w-full truncate rounded-sm bg-transparent text-ink [field-sizing:content] hover:bg-paper-2 focus:bg-paper-3 ${cls}`}
        placeholder="Untitled rule"
        spellCheck={false}
      />
    </>
  );

  const trade = (
    // A div, not a p: the market popover inside it holds a form.
    <div>
      <b className="font-semibold text-ink">Trade</b>{' '}
      <MarketToken
        label={short}
        value={symbolInput}
        onChange={setSymbolInput}
        onLoad={loadSymbol}
        onUpload={() => fileRef.current?.click()}
        loading={loading}
        describedBy={loadError ? ids.loadErr : undefined}
      />{' '}
      <select className="token token-quiet" aria-label="Side" value={strategy.side} onChange={(e) => setStrategy({ ...strategy, side: e.target.value as Strategy['side'] })}>
        <option value="long">long</option>
        <option value="short">short</option>
      </select>{' '}
      on{' '}
      <select
        className="token token-quiet"
        aria-label="Bar size"
        value={interval}
        onChange={(e) => {
          setMessage(null);
          setSession((p) => ({ ...p, interval: e.target.value as Interval }));
        }}
      >
        {INTERVALS.map((i) => (
          <option key={i} value={i} disabled={upload && !!uploadBase && !uploadChoices(uploadBase).includes(i)}>
            {i === '1h' && uploadBase && upload && isIntraday(uploadBase) && uploadBase !== '1h' ? unitOf(uploadBase).label.toLowerCase() : UNIT[i].label.toLowerCase()}
          </option>
        ))}
      </select>{' '}
      bars from{' '}
      <select
        className="token"
        aria-label="First year"
        disabled={!years.length}
        value={session.startYear ?? ''}
        onChange={(e) => setSession((p) => ({ ...p, startYear: e.target.value ? +e.target.value : null }))}
      >
        <option value="">{firstYear ?? '…'}</option>
        {fromYears.map((y) => (
          <option key={y}>{y}</option>
        ))}
      </select>{' '}
      to{' '}
      <select
        className="token"
        aria-label="Last year"
        disabled={!years.length}
        value={session.endYear ?? ''}
        onChange={(e) => setSession((p) => ({ ...p, endYear: e.target.value ? +e.target.value : null }))}
      >
        <option value="">{lastYear ?? '…'}</option>
        {toYears.map((y) => (
          <option key={y}>{y}</option>
        ))}
      </select>{' '}
      with <NumberToken label="Size of each trade in percent of the account" value={strategy.sizePct} min={LIMITS.sizePct[0]} max={LIMITS.sizePct[1]} onChange={(v) => setStrategy({ ...strategy, sizePct: v })} suffix="%" /> of
      the account.
    </div>
  );

  const status = (
    <div aria-live="polite" className="empty:hidden">
      {loadError && (
        <Notice
          tone="bad"
          flag
          title={`Could not load ${displaySymbol(loadError.symbol)}`}
          action={
            loadError.retry ? (
              <Button onClick={retry} className="text-sm">
                Retry
              </Button>
            ) : undefined
          }
        >
          <span id={ids.loadErr} className="text-sm">
            {loadError.text}
            {bars ? ` The page still shows ${bars.uploaded ? bars.uploaded.fileName : bars.symbol}.` : ''}
          </span>
        </Notice>
      )}
      {!loadError && (upload ? !!uploadBase && uploadBase !== interval && !(interval === '1h' && isIntraday(uploadBase)) : interval === '1h') && (
        <p className="text-sm text-ink-3">
          {upload ? `Bars from the uploaded file, combined into ${UNIT[interval].many}. Bars can be made longer than the file's, never shorter.` : INTERVAL_NOTE[interval]}
        </p>
      )}
    </div>
  );

  const foot = (
    <>
      <p>
        <button type="button" className="link min-h-8" onClick={() => fileRef.current?.click()}>
          Upload a price file
        </button>
      </p>
      <p className="font-mono text-sm leading-6 text-ink-3" aria-live="polite">
        {loading ? (
          <>Loading {displaySymbol(symbol)}…</>
        ) : bars ? (
          <>
            <span className="break-all">{bars.uploaded ? bars.uploaded.fileName : bars.symbol}</span> · {barCount(window_.end - window_.start, bars.interval)} · {bars.uploaded ? 'your file' : 'Yahoo'}
            <br />
            {barTime(bars.d[window_.start], bars.interval)} to {barTime(bars.d[window_.end - 1], bars.interval)}
          </>
        ) : null}
      </p>
      {bars && (
        <p className="text-sm text-ink-3">
          {bars.uploaded
            ? 'Prices are used exactly as they appear in the file, which stays in this tab.'
            : `${asset?.n ?? bars.name}. ${
                isIntraday(bars.interval)
                  ? 'Exchange time, adjusted for splits but not dividends.'
                  : bars.interval === '1wk' || bars.interval === '1mo'
                    ? 'Built from daily prices adjusted for splits and dividends; each bar is dated by its first trading day.'
                    : 'Adjusted for splits and dividends.'
              }`}
        </p>
      )}
      <a href="#main" onClick={(e) => jumpTo(e, 'main')} className="link mt-2 self-start lg:hidden">
        See the verdict
      </a>
    </>
  );

  const ready = run?.ok && dBars;
  const tradesCount = run?.ok ? run.result.trades.length : null;

  return (
    <>
      {/* The URL hash holds the strategy, so in-page jumps move focus without touching it. */}
      <a href="#main" className="skip-link" onClick={(e) => jumpTo(e, 'main')}>
        Skip to the results
      </a>
      <a href="#protocol" className="skip-link" onClick={(e) => jumpTo(e, 'protocol')}>
        Skip to the rule
      </a>
      <header className="sticky top-0 z-40 border-b border-rule bg-paper">
        <div className="flex h-14 items-center gap-4 px-4 sm:px-8">
          <Wordmark href="/" small />
          <span aria-hidden="true" className="hidden h-6 w-px bg-rule-2 md:block" />
          <div className="hidden min-w-0 items-baseline gap-2 md:flex">
            {nameInput(ids.name, 'px-1 -mx-1')}
            <span className="shrink-0 whitespace-nowrap text-ink-3">on {short}</span>
          </div>
          <div className="flex-1" />
          <nav aria-label="Site" className="flex items-center gap-6">
            <a href="/validation/" className="hidden text-ink-2 hover:text-ink lg:inline">
              Method
            </a>
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="hidden text-ink-2 hover:text-ink lg:inline">
              Source
            </a>
            <ThemeToggle />
          </nav>
          <Button variant="primary" onClick={share} title="Copy a link that reopens this exact backtest">
            {copied ? 'Link copied' : 'Copy link'}
          </Button>
        </div>
      </header>
      <p className="sr-only" role="status" aria-live="polite">
        {copied ? 'Link copied to the clipboard.' : ''}
      </p>

      <div className="lg:grid lg:grid-cols-[352px_minmax(0,1fr)]">
        <aside id="protocol" aria-label="The rule" className="scroll-thin bg-paper-2 px-5 py-8 sm:px-8 lg:sticky lg:top-14 lg:z-35 lg:h-[calc(100dvh-56px)] lg:overflow-y-auto">
          <div className="mb-6 md:hidden">{nameInput(ids.nameM, 'text-lg font-medium')}</div>
          <Protocol strategy={strategy} onChange={setStrategy} onMessage={setMessage} trade={trade} interval={bars?.interval ?? interval} foot={foot} status={status} />
        </aside>

        <main id="main" tabIndex={-1} className="min-w-0 px-5 pb-24 sm:px-10">
          {/* One page title for every tab; each tab's own answer is an h2 under it. */}
          <h1 className="sr-only">
            Placebo backtest: {strategy.name || 'your rule'} on {short}
          </h1>
          <div className="sticky top-14 z-30 bg-paper">
            <Tabs<Tab>
              label="Result views"
              idPrefix="results"
              value={tab}
              onChange={openTab}
              meta="computed in your browser"
              items={[
                { key: 'verdict', label: 'Verdict' },
                { key: 'price', label: 'Price and trades', short: 'Price' },
                { key: 'stats', label: 'Statistics' },
                { key: 'trades', label: 'Trades', count: tradesCount ?? undefined },
                { key: 'optimize', label: 'Optimize and validate', short: 'Optimize' },
                { key: 'breadth', label: 'Across markets', short: 'Markets' },
                { key: 'live', label: 'Live signal', short: 'Live' },
              ]}
            />
          </div>

          {run?.ok && lookback && windowBars <= lookback.bars && (
            <Notice tone="warn" title="Not enough history for this rule" className="mt-8" flag>
              It uses {lookback.words}, which needs {plural(lookback.bars, unit.one, unit.many)} of prices before it has a value, but the selected years hold only {plural(windowBars, unit.one, unit.many)}.
              It can never trigger here, so choose a wider range of years, shorter bars or shorter periods.
            </Notice>
          )}
          {run && !run.ok && (
            <Notice tone="bad" title="This backtest cannot run" role="alert" className="mt-8">
              {run.error}
            </Notice>
          )}
          {!bars && loadError && <p className="mt-10 max-w-[40rem] text-ink-2">The results appear here once prices have loaded. The note under the rule says what went wrong.</p>}
          {!bars && !loadError && (
            <div aria-busy="true" aria-label={`Loading ${displaySymbol(symbol)}`} className="grid grid-cols-1 gap-16 pt-10 xl:grid-cols-[minmax(0,1fr)_256px]">
              <div>
                <Skeleton className="h-4 w-64" />
                <Skeleton className="mt-4 h-8 w-[28rem] max-w-full" />
                <Skeleton className="mt-4 h-5 w-full max-w-[40rem]" />
                <Skeleton className="mt-12 h-[392px]" />
              </div>
              <div className="space-y-6">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-10" />
                ))}
              </div>
            </div>
          )}

          {bars && dBars && (
            <div aria-busy={stale || loading} className={`transition-opacity duration-150 ${stale || loading ? 'opacity-60' : ''}`}>
              {ready && tab === 'verdict' && (
                <TabPanel idPrefix="results" tab="verdict">
                  <VerdictView
                    bars={dBars}
                    result={run.result}
                    stats={run.stats}
                    placebo={placebo}
                    strategy={dStrategy}
                    label={label}
                    initial={INITIAL}
                    onAllStatistics={() => {
                      openTab('stats');
                      document.getElementById('results-tab-stats')?.focus();
                    }}
                  />
                </TabPanel>
              )}
              {tab === 'price' && (
                <TabPanel idPrefix="results" tab="price">
                  <Figure
                    className="pt-10"
                    headingLevel={2}
                    rule={false}
                    title={
                      <>
                        {dBars.uploaded ? dBars.uploaded.fileName : dBars.symbol} <span className="font-normal text-ink-3">{asset?.n ?? (dBars.uploaded ? '' : dBars.name)}</span>
                      </>
                    }
                    readout={
                      <label htmlFor={ids.log} className="flex min-h-6 cursor-pointer items-center gap-2 font-sans">
                        <input id={ids.log} type="checkbox" checked={logScale} onChange={(e) => setLogScale(e.target.checked)} /> Log scale
                      </label>
                    }
                  >
                    <PriceChart bars={dBars} start={dWindow.start} end={dWindow.end} indicators={indicators} result={run?.ok ? run.result : null} logScale={logScale} theme={theme} />
                  </Figure>
                </TabPanel>
              )}
              {ready && tab === 'stats' && (
                <TabPanel idPrefix="results" tab="stats">
                  <StatisticsView bars={dBars} result={run.result} stats={run.stats} initial={INITIAL} theme={theme} label={label} />
                </TabPanel>
              )}
              {ready && tab === 'trades' && (
                <TabPanel idPrefix="results" tab="trades">
                  <TradesTable bars={dBars} result={run.result} />
                </TabPanel>
              )}
              {/* The optimizer stays mounted once opened, so its ranges and last sweep survive tab switches. */}
              {ready && (opened.optimize || tab === 'optimize') && (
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
              {(opened.breadth || tab === 'breadth') && (
                <TabPanel idPrefix="results" tab="breadth" hidden={tab !== 'breadth'}>
                  <Breadth strategy={dStrategy} interval={interval} startYear={session.startYear} endYear={session.endYear} onOpen={openMarket} />
                </TabPanel>
              )}
              {/* The monitor keeps checking once opened, so alerts keep working while other tabs are open. */}
              {(opened.live || tab === 'live') && (
                <TabPanel idPrefix="results" tab="live" hidden={tab !== 'live'}>
                  <LiveMonitor
                    strategy={dStrategy}
                    symbol={dBars.uploaded ? symbol : dBars.symbol}
                    interval={isInterval(dBars.interval ?? '1d') ? ((dBars.interval ?? '1d') as Interval) : interval}
                    startYear={session.startYear}
                    endYear={session.endYear}
                    fallback={dBars}
                    onOpen={openMarket}
                  />
                </TabPanel>
              )}
            </div>
          )}
        </main>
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

      <SiteFooter
        links={[
          { href: '/', label: 'Overview' },
          { href: '/validation/', label: 'How it was checked' },
          SOURCE_LINK,
        ]}
        extra={
          <button type="button" onClick={() => setAbout(true)} aria-haspopup="dialog" className="self-start text-left text-foot-ink underline decoration-foot-rule decoration-1 underline-offset-[5px] hover:decoration-foot-ink">
            About Placebo
          </button>
        }
      />
      <div aria-live="polite" aria-atomic="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end p-4 sm:p-6">
        {message && (
          <Toast tone={message.tone} title={message.title} onDismiss={() => setMessage(null)}>
            {message.text}
          </Toast>
        )}
      </div>
      <AboutDialog open={about} onClose={() => setAbout(false)} />
    </>
  );
}
