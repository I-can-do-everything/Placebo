import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Code2, Link2, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { StrategyBuilder } from './components/StrategyBuilder';
import { PriceChart } from './components/Charts';
import { Results, TradesTable } from './components/Results';
import { Optimizer } from './components/Optimizer';
import { Card, Tabs, inputCls } from './components/ui';
import { runBacktest, type BacktestResult } from './core/engine';
import { computeStats, type Stats } from './core/metrics';
import { COMPARATOR_LABEL, operandLabel, strategyIndicators, type RuleGroup, type Strategy } from './core/strategy';
import { loadBars, loadIndex, parseOhlcvCsv, registerUpload, type AssetInfo, type SymbolBars } from './lib/data';
import { decodeSession, encodeSession, type Session } from './lib/share';
import { dayISO } from './lib/format';
import logo from './logo.svg';

/** Update after pushing the repository. */
const REPO_URL = 'https://github.com/I-can-do-everything/L-AURA-Haute-Couture-Drape-Configurator';
const INITIAL = 10_000;

type Tab = 'results' | 'trades' | 'optimize';
type RunState = { ok: true; result: BacktestResult; stats: Stats } | { ok: false; error: string };

const describe = (g: RuleGroup) =>
  g.rules.length
    ? g.rules.map((c) => `${operandLabel(c.left)} ${COMPARATOR_LABEL[c.op]} ${operandLabel(c.right)}`).join(g.logic === 'all' ? ' AND ' : ' OR ')
    : null;

function summary(s: Strategy, sym: string) {
  const entry = describe(s.entry);
  const exit = describe(s.exit);
  const risk = [
    s.risk.stopLossPct != null && `${s.risk.stopLossPct}% stop`,
    s.risk.takeProfitPct != null && `${s.risk.takeProfitPct}% target`,
    s.risk.trailingStopPct != null && `${s.risk.trailingStopPct}% trailing stop`,
    s.risk.maxBars != null && `max ${s.risk.maxBars} bars`,
  ].filter(Boolean);
  return { entry: entry ? `Go ${s.side} ${sym} at the next open when ${entry}.` : 'No entry rules yet.', exit: exit ? `Exit when ${exit}.` : null, risk: risk.join(' · ') };
}

export default function App() {
  const [session, setSession] = useState<Session>(() => decodeSession(window.location.hash));
  const [symbolInput, setSymbolInput] = useState(session.symbol);
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [bars, setBars] = useState<SymbolBars | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('results');
  const [logScale, setLogScale] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { strategy, symbol } = session;

  useEffect(() => {
    loadIndex()
      .then((i) => setAssets(i.assets))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoadError(null);
    let alive = true;
    loadBars(symbol)
      .then((b) => alive && setBars(b))
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
    };
  }, [symbol]);

  useEffect(() => {
    const h = '#' + encodeSession(session);
    if (window.location.hash !== h) history.replaceState(null, '', h);
  }, [session]);

  const ready = bars && bars.symbol.toUpperCase() === symbol;
  const years = useMemo(() => {
    if (!bars) return [];
    const a = new Date(bars.d[0] * 86400000).getUTCFullYear();
    const b = new Date(bars.d[bars.d.length - 1] * 86400000).getUTCFullYear();
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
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

  const run = useMemo((): RunState | null => {
    if (!ready || !bars) return null;
    if (window_.end - window_.start < 30) return { ok: false, error: 'Select a longer date range (at least 30 bars).' };
    try {
      const result = runBacktest(bars, strategy, { start: window_.start, end: window_.end, initialCapital: INITIAL });
      return { ok: true, result, stats: computeStats(result, bars.d) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [ready, bars, strategy, window_]);

  const indicators = useMemo(() => strategyIndicators(strategy), [strategy]);
  const setStrategy = (s: Strategy) => setSession((prev) => ({ ...prev, strategy: s }));
  const sum = summary(strategy, symbol);

  const loadSymbol = (s: string) => {
    const sym = s.trim().toUpperCase().split(/\s/)[0];
    if (sym && /^[A-Z0-9.\-^=]{1,15}$/.test(sym)) setSession((prev) => ({ ...prev, symbol: sym }));
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1700px] flex-wrap items-center gap-3 px-4 py-2.5">
          <a href="#" onClick={(e) => e.preventDefault()} className="group mr-3 flex items-center gap-2.5" aria-label="Placebo">
            <img src={logo} alt="" className="h-9 w-9 drop-shadow-[0_4px_14px_rgba(51,140,237,0.35)] transition group-hover:rotate-[-8deg]" />
            <div className="leading-none">
              <h1 className="brand-wordmark text-[28px]">Placebo</h1>
              <p className="mt-1 text-[10.5px] font-medium uppercase tracking-[0.18em] text-ink-3">Is your edge real?</p>
            </div>
          </a>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              loadSymbol(symbolInput);
            }}
          >
            <input list="symbols" className={`${inputCls} w-40 font-mono uppercase`} value={symbolInput} onChange={(e) => setSymbolInput(e.target.value)} aria-label="Symbol" placeholder="Ticker" />
            <button className="rounded-lg bg-s1 px-3 py-1.5 text-sm font-medium text-white hover:bg-[#2a7ad6]">Load</button>
            <datalist id="symbols">
              {assets.map((a) => (
                <option key={a.s} value={a.s}>
                  {a.n}
                </option>
              ))}
            </datalist>
          </form>
          <select className="rounded-lg border border-line bg-bg px-2 py-1.5 text-sm" aria-label="From year" value={session.startYear ?? ''} onChange={(e) => setSession((p) => ({ ...p, startYear: e.target.value ? +e.target.value : null }))}>
            <option value="">From: start</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <select className="rounded-lg border border-line bg-bg px-2 py-1.5 text-sm" aria-label="To year" value={session.endYear ?? ''} onChange={(e) => setSession((p) => ({ ...p, endYear: e.target.value ? +e.target.value : null }))}>
            <option value="">To: latest</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink-2 hover:text-ink" title="Upload OHLCV CSV">
            <Upload size={13} /> CSV
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const sym = f.name.replace(/\.csv$/i, '').replace(/[^A-Za-z0-9.\-]/g, '').toUpperCase().slice(0, 12) || 'CUSTOM';
                const b = parseOhlcvCsv(await f.text(), sym);
                registerUpload(b);
                setSymbolInput(b.symbol);
                setSession((p) => ({ ...p, symbol: b.symbol }));
              } catch (err) {
                alert(`Could not read CSV: ${(err as Error).message}`);
              }
            }}
          />
          <span className="hidden items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-2 xl:inline-flex">
            <ShieldCheck size={12} className="text-good" /> runs 100% in your browser
          </span>
          <div className="flex-1" />
          <button
            onClick={async () => {
              await navigator.clipboard?.writeText(window.location.href);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink-2 hover:text-ink"
          >
            {copied ? <Check size={13} /> : <Link2 size={13} />} {copied ? 'Copied' : 'Share'}
          </button>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink-2 hover:text-ink">
            <Code2 size={13} /> Source
          </a>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1700px] grid-cols-1 gap-4 px-3 py-4 sm:px-4 lg:grid-cols-[400px_minmax(0,1fr)]">
        <div className="min-w-0">
          <StrategyBuilder strategy={strategy} onChange={setStrategy} />
        </div>

        <div className="min-w-0 space-y-4">
          <div className="rounded-xl border border-line bg-panel px-4 py-3 text-sm">
            <p>
              <span className="mr-2 rounded bg-s1/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-s1">Entry</span>
              {sum.entry}
            </p>
            {sum.exit && (
              <p className="mt-1">
                <span className="mr-2 rounded bg-s2/15 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-s2">Exit</span>
                {sum.exit}
              </p>
            )}
            {sum.risk && <p className="mt-1 text-xs text-ink-2">Risk: {sum.risk}</p>}
          </div>

          {loadError && <div className="rounded-xl border border-[#dc3c3d]/50 bg-[#dc3c3d]/10 p-4 text-sm">{loadError}</div>}
          {!ready && !loadError && (
            <div className="flex h-96 items-center justify-center gap-2 rounded-xl border border-line bg-panel text-ink-2">
              <Loader2 size={18} className="animate-spin" /> Loading {symbol}…
            </div>
          )}

          {ready && bars && (
            <>
              <Card
                title={
                  <span>
                    <span className="font-mono">{bars.symbol}</span> <span className="font-normal text-ink-2">{bars.name}</span>
                  </span>
                }
                subtitle={`${dayISO(bars.d[window_.start])} → ${dayISO(bars.d[window_.end - 1])} · ${(window_.end - window_.start).toLocaleString()} daily bars, dividend-adjusted`}
                right={
                  <label className="flex items-center gap-1 text-xs text-ink-2">
                    <input type="checkbox" checked={logScale} onChange={(e) => setLogScale(e.target.checked)} /> Log scale
                  </label>
                }
              >
                <PriceChart bars={bars} start={window_.start} end={window_.end} indicators={indicators} result={run?.ok ? run.result : null} logScale={logScale} />
              </Card>

              <Tabs<Tab>
                value={tab}
                onChange={setTab}
                items={[
                  { key: 'results', label: 'Performance' },
                  { key: 'trades', label: `Trades${run?.ok ? ` (${run.result.trades.length})` : ''}` },
                  { key: 'optimize', label: 'Optimize & validate' },
                ]}
              />
              {run && !run.ok && <div className="rounded-xl border border-[#dc3c3d]/50 bg-[#dc3c3d]/10 p-4 text-sm">{run.error}</div>}
              {run?.ok && (
                <>
                  {tab === 'results' && <Results bars={bars} result={run.result} stats={run.stats} initial={INITIAL} strategy={strategy} />}
                  {tab === 'trades' && <TradesTable bars={bars} result={run.result} />}
                  {tab === 'optimize' && <Optimizer bars={bars} strategy={strategy} start={window_.start} end={window_.end} onApply={setStrategy} />}
                </>
              )}
            </>
          )}
          <footer className="pb-6 pt-2 text-center text-[11px] text-ink-3">
            Signals evaluate on the close and fill at the next open, with commissions and slippage. Educational tool, not investment advice. Data: Yahoo Finance.
          </footer>
        </div>
      </main>
    </div>
  );
}
