import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { conditionDistances, monitorState, SEARCH_RANGE, stateKey, type ConditionDistance, type MonitorState } from '../core/monitor';
import { COMPARATOR_LABEL, operandLabel, type Strategy } from '../core/strategy';
import { barTime, unitOf, yearWindow, type Interval } from '../core/timeframe';
import { BASKETS } from '../lib/baskets';
import type { SymbolBars } from '../lib/data';
import { pct, signedPct } from '../lib/format';
import { CADENCE, fetchQuote, liveSeries, nextCheckMs, notify, notifyPermission, QuoteError, quoteInterval, requestNotifyPermission, startPoller, type LiveSeries, type NotifyPermission, type Quote } from '../lib/live';
import { isUploadSymbol } from '../lib/share';
import { useAnnouncer } from '../lib/useAnnouncer';
import summary from '../validation/results/summary.json';
import { VALIDATION_URL } from './Reliability';
import { Block, Button, Disclosure, Field, Notice, selectCls } from './ui';

/** One reading in the row of four at the top: a label, the value, and a line under it. */
function Reading({ label, value, sub, words = false }: { label: string; value: string; sub?: string; words?: boolean }) {
  return (
    <div className="min-w-0 border-t border-rule pt-3">
      <dt className="text-sm text-ink-3">{label}</dt>
      <dd className={`mt-1 text-lg text-ink ${words ? 'font-medium' : 'font-mono'}`}>{value}</dd>
      {sub && <dd className="mt-1 text-sm text-ink-3">{sub}</dd>}
    </div>
  );
}

/** Measured on held-out stocks: how often a fresh provisional daily signal survived to the close. */
const measured = (summary as { live?: { held: { hours: number; held: number }[] } }).live?.held;

/** Basket markets checked at once. */
const PARALLEL = 4;
/** No more than one notification per market in this time, so a signal that flickers intraday does not nag. */
const NOTIFY_GAP_MS = 5 * 60_000;

type Live = { key: string; quote: Quote; series: LiveSeries; checkedAt: number };
type BasketEntry = { quote: Quote; series: LiveSeries } | { error: string };
type BasketRow = { symbol: string; quote?: Quote; series?: LiveSeries; state?: MonitorState; error?: string };

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Prices with two decimals from 1 up, four significant digits below. */
export function fmtPrice(x: number): string {
  if (!Number.isFinite(x)) return '—';
  if (Math.abs(x) >= 1) return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return x.toPrecision(4);
}

/** "New York time" for America/New_York, "UTC" for UTC. */
const zoneWords = (tz: string) => (tz === 'UTC' || tz === 'GMT' ? 'UTC' : `${(tz.split('/').pop() ?? tz).replace(/_/g, ' ')} time`);

function clock(unix: number, tz: string, withDay = true): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}) }).format(unix * 1000);
  } catch {
    return new Date(unix * 1000).toISOString().slice(0, 16).replace('T', ' ');
  }
}

const localClock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** "4 minutes ago", "2 hours ago", "3 days ago". */
export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 90) return s < 45 ? 'under a minute ago' : 'a minute ago';
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}

const waitWords = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${m} ${m === 1 ? 'minute' : 'minutes'}`;
};

/** What the latest close tells the strategy to do, in a few words. */
export function actionWords(s: MonitorState, side: 'long' | 'short'): string {
  if (s.ruined) return 'No money left to trade';
  if (s.pending?.kind === 'entry') return side === 'long' ? 'Buy at the next open' : 'Sell short at the next open';
  if (s.pending?.kind === 'exit') return `${side === 'long' ? 'Sell' : 'Buy back'} at the next open${s.pending.reason === 'time' ? ' (time limit)' : ''}`;
  return s.position ? 'Stay in' : 'Stay out';
}

const positionWords = (s: MonitorState) => (s.position ? (s.position.side === 'long' ? 'Long' : 'Short') : 'Out of the market');

const REASON_WORDS: Record<string, string> = {
  signal: 'exit rule',
  stop: 'stop loss',
  trailing: 'trailing stop',
  target: 'profit target',
  time: 'time limit',
  ruin: 'margin call',
};

/** One sentence for a change of state, for the live region and the notification. */
export function changeWords(symbol: string, s: MonitorState, side: 'long' | 'short', forming: boolean, price: number): string {
  const act = actionWords(s, side);
  if (s.pending)
    return forming
      ? `${symbol}: provisional ${s.pending.kind} signal. If the bar closed at ${fmtPrice(price)}, the rules would ${act.charAt(0).toLowerCase()}${act.slice(1)}.`
      : `${symbol}: ${s.pending.kind} signal at the latest close. ${act}.`;
  return `${symbol}: ${positionWords(s).toLowerCase()}, no signal at the ${forming ? 'current price' : 'latest close'}. ${act}.`;
}

function ruleWords(d: ConditionDistance): string {
  return `${operandLabel(d.condition.left)} ${COMPARATOR_LABEL[d.condition.op]} ${operandLabel(d.condition.right)}`;
}

function valueWords(d: ConditionDistance): string {
  if (!Number.isFinite(d.left) || !Number.isFinite(d.right)) return 'Still warming up';
  const v = (x: number) => (Math.abs(x) >= 1 || x === 0 ? x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : x.toPrecision(3));
  // A relative gap only means something when both sides are on the same side of zero.
  const gap = d.right !== 0 && Math.sign(d.left) === Math.sign(d.right) ? ` (${pct(Math.abs(d.left / d.right - 1), 1)} ${d.left >= d.right ? 'above' : 'below'})` : '';
  return `${v(d.left)} against ${v(d.right)}${gap}`;
}

function flipWords(d: ConditionDistance, forming: boolean, unit: string): string {
  const when = forming ? `the ${unit} closes` : `the next ${unit} closes`;
  if (!d.priceDependent) return 'Does not depend on the price';
  if (!d.flip) return `No close within ${Math.round(SEARCH_RANGE * 100)}% of the price changes it in one ${unit}`;
  const dir = d.flip.change > 0 ? 'at or above about' : 'at or below about';
  return `${d.base ? 'Stops holding' : 'Holds'} if ${when} ${dir} ${fmtPrice(d.flip.price)} (${signedPct(d.flip.change, 1)})`;
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

export function LiveMonitor({
  strategy,
  symbol,
  interval,
  startYear,
  endYear,
  fallback,
  onOpen,
}: {
  strategy: Strategy;
  symbol: string;
  interval: Interval;
  startYear: number | null;
  endYear: number | null;
  /** The bars the backtest uses, shown until live prices arrive (and for uploads, instead of them). */
  fallback: SymbolBars;
  onOpen: (symbol: string) => void;
}) {
  const ids = { basket: useId(), status: useId() };
  const uploaded = isUploadSymbol(symbol) || !!fallback.uploaded;
  const key = `${symbol}|${interval}`;
  const unit = unitOf(interval);
  const [paused, setPaused] = useState(false);
  const [alerts, setAlerts] = useState(false);
  const [perm, setPerm] = useState<NotifyPermission>(notifyPermission);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<{ key: string; text: string; retryIn: number | null } | null>(null);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [basketKey, setBasketKey] = useState('');
  const [basketData, setBasketData] = useState<Record<string, BasketEntry>>({});
  const [basketRows, setBasketRows] = useState<BasketRow[]>([]);
  const [basketNext, setBasketNext] = useState<number | null>(null);
  const [basketError, setBasketError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [said, announce] = useAnnouncer(20_000);
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const manual = useRef(false);
  const lastNotified = useRef(new Map<string, number>());
  const strategyRef = useRef(strategy);
  strategyRef.current = strategy;
  const strategyKey = JSON.stringify({ ...strategy, name: '' });
  const basket = BASKETS.find((b) => b.key === basketKey);

  const sendAlert = (sym: string, text: string) => {
    if (!alertsRef.current) return;
    const last = lastNotified.current.get(sym) ?? 0;
    if (Date.now() - last < NOTIFY_GAP_MS) return;
    if (notify(`Placebo: ${sym}`, text, `placebo-${sym}`)) lastNotified.current.set(sym, Date.now());
  };

  // ---- the open ticker ----
  useEffect(() => {
    if (uploaded || paused) {
      setNextAt(null);
      return;
    }
    let failed = false;
    return startPoller({
      tick: async (signal) => {
        const q = await fetchQuote(symbol, quoteInterval(interval), signal);
        const series = await liveSeries(symbol, interval, q);
        if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        setLive({ key, quote: q, series, checkedAt: Date.now() });
        setError(null);
        if (failed) announce(`Live prices for ${symbol} are back.`);
        failed = false;
        return nextCheckMs(series.open, q.session, CADENCE.open);
      },
      onError: (e, retryIn) => {
        failed = true;
        const text = e instanceof QuoteError ? e.message : `Could not check ${symbol}.`;
        setError({ key, text, retryIn });
        announce(`Could not refresh ${symbol}. ${retryIn == null ? 'Live prices are not available here.' : `Trying again in ${waitWords(retryIn)}.`}`);
      },
      whileHidden: () => (alertsRef.current ? CADENCE.hidden : null),
      onSchedule: setNextAt,
    });
  }, [symbol, interval, key, paused, nonce, uploaded, announce]);

  const current = live?.key === key ? live : null;
  const bars = current?.series.bars ?? fallback;
  const forming = current?.series.forming ?? false;
  const start = useMemo(() => yearWindow(bars.d, startYear, null).start, [bars, startYear]);
  const state = useMemo(() => monitorState(bars, strategy, start), [bars, strategy, start]);
  const distances = useMemo(() => conditionDistances(bars, strategy, forming), [bars, strategy, forming]);
  const n = bars.c.length;
  const price = current?.quote.price ?? bars.c[n - 1];

  // ---- announce and notify when the state changes between two live checks ----
  const prev = useRef<{ ctx: string; key: string } | null>(null);
  const sk = stateKey(state);
  useEffect(() => {
    const ctx = `${key}|${strategyKey}|${startYear}|${current ? 'live' : 'base'}`;
    const was = prev.current;
    prev.current = { ctx, key: sk };
    if (!current) return;
    // A check the user asked for is answered at once; one that ran on its own speaks only on a change.
    const asked = manual.current;
    manual.current = false;
    if (was && was.ctx === ctx && was.key !== sk) {
      const text = changeWords(symbol, state, strategy.side, forming, price);
      announce(text, asked);
      sendAlert(symbol, text);
    } else if (asked) announce(`Checked ${symbol}: ${fmtPrice(price)}. No change: ${actionWords(state, strategy.side).toLowerCase()}.`, true);
  }, [sk, key, strategyKey, startYear, current]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- the basket ----
  useEffect(() => {
    setBasketData({});
    setBasketError(null);
  }, [basketKey, interval]);
  useEffect(() => {
    if (!basket || paused) {
      setBasketNext(null);
      return;
    }
    return startPoller({
      tick: async (signal) => {
        const queue = [...basket.symbols];
        let wait: number = CADENCE.closed;
        let ok = 0;
        let firstError: unknown = null;
        const next = async (): Promise<void> => {
          const sym = queue.shift();
          if (!sym || signal.aborted) return;
          try {
            const q = await fetchQuote(sym, quoteInterval(interval), signal);
            const series = await liveSeries(sym, interval, q);
            wait = Math.min(wait, nextCheckMs(series.open, q.session, CADENCE.basket));
            ok++;
            setBasketData((d) => ({ ...d, [sym]: { quote: q, series } }));
          } catch (e) {
            if ((e as Error)?.name === 'AbortError') return;
            firstError ??= e;
            setBasketData((d) => ({ ...d, [sym]: d[sym] && 'quote' in d[sym] ? d[sym] : { error: e instanceof QuoteError ? e.message : `Could not check ${sym}.` } }));
          }
          return next();
        };
        await Promise.all(Array.from({ length: PARALLEL }, next));
        if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        if (ok === 0 && firstError) throw firstError;
        setBasketError(null);
        return wait;
      },
      onError: (e, retryIn) => setBasketError(`${e instanceof QuoteError ? e.message : 'The basket could not be checked.'} ${retryIn == null ? '' : `Trying again in ${waitWords(retryIn)}.`}`),
      whileHidden: () => (alertsRef.current ? CADENCE.hidden : null),
      onSchedule: setBasketNext,
      refreshOnShowAfter: CADENCE.basket,
    });
  }, [basketKey, interval, paused, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Basket states are worked out one market per task, so editing the rules never freezes the page.
  const basketPrev = useRef<{ ctx: string; keys: Map<string, string> }>({ ctx: '', keys: new Map() });
  useEffect(() => {
    if (!basket) {
      setBasketRows([]);
      return;
    }
    const ctx = `${basketKey}|${interval}|${strategyKey}|${startYear}`;
    const s = strategyRef.current;
    const syms = basket.symbols;
    const rows: BasketRow[] = [];
    let i = 0;
    let cancelled = false;
    const changes: string[] = [];
    const step = () => {
      if (cancelled) return;
      const sym = syms[i];
      const e = basketData[sym];
      if (!e) rows.push({ symbol: sym });
      else if ('error' in e) rows.push({ symbol: sym, error: e.error });
      else {
        const b = e.series.bars;
        const st = monitorState(b, s, yearWindow(b.d, startYear, null).start);
        rows.push({ symbol: sym, quote: e.quote, series: e.series, state: st });
        const k = stateKey(st);
        const before = basketPrev.current.ctx === ctx ? basketPrev.current.keys.get(sym) : undefined;
        if (before != null && before !== k) {
          const text = changeWords(sym, st, s.side, e.series.forming, e.quote.price);
          changes.push(text);
          sendAlert(sym, text);
        }
        if (basketPrev.current.ctx !== ctx) basketPrev.current = { ctx, keys: new Map() };
        basketPrev.current.keys.set(sym, k);
      }
      i++;
      if (i < syms.length) setTimeout(step, 0);
      else {
        setBasketRows(rows);
        if (changes.length) announce(changes.length === 1 ? changes[0] : `${changes.length} markets in the basket changed. ${changes.join(' ')}`);
      }
    };
    step();
    return () => {
      cancelled = true;
    };
  }, [basketData, basketKey, interval, strategyKey, startYear]); // eslint-disable-line react-hooks/exhaustive-deps

  // A clock for "3 minutes ago" and the next check; once a second only while something is scheduled.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!current) return;
    const t = setInterval(() => document.visibilityState === 'visible' && setTick((x) => x + 1), 15_000);
    return () => clearInterval(t);
  }, [current]);

  const toggleAlerts = async () => {
    if (alerts) {
      setAlerts(false);
      setMessage(null);
      announce('Alerts are off.', true);
      return;
    }
    const p = await requestNotifyPermission();
    setPerm(p);
    if (p === 'granted') {
      setAlerts(true);
      setMessage(null);
      announce('Alerts are on.', true);
    } else
      setMessage(
        p === 'denied'
          ? 'This browser is set to block notifications from this site. Allow them in the site settings (usually the icon to the left of the address), then press the button again.'
          : p === 'unsupported'
            ? 'This browser does not offer notifications to web pages. Changes are still announced on this page.'
            : 'Notifications were not allowed, so alerts stay off. Changes are still announced on this page.',
      );
  };

  const q = current?.quote;
  const errNow = error?.key === key ? error : null;
  const lastBar = n - 1;
  const lastDate = barTime(bars.d[lastBar], bars.interval);
  const side = strategy.side;
  const ev = state.lastEvent;
  const pos = state.position;
  const change = q?.recent && q.previousClose ? q.price / q.previousClose - 1 : null;
  const entryRules = distances.filter((d) => d.group === 'entry');
  const exitRules = distances.filter((d) => d.group === 'exit');
  const nowSec = Date.now() / 1000;

  const status = uploaded
    ? `This is an uploaded file, so there are no live prices. The view shows where the rules stand at the file's last bar, ${lastDate}.`
    : paused
      ? 'Updates are paused. Nothing is fetched until you resume them.'
      : errNow
        ? `${errNow.text} ${errNow.retryIn == null ? 'The view shows the latest bars this page already had.' : `Trying again in ${waitWords(errNow.retryIn)}.`}`
        : !current
          ? `Fetching the latest price for ${symbol}…`
          : `Checked at ${localClock(current.checkedAt)}. ${current.series.open ? 'The market is open' : 'The market is closed'}${
              nextAt ? `, so the next check is at ${localClock(nextAt)}` : ', and checks wait until this tab is shown again'
            }.${alerts ? '' : ' Checks pause while this tab is hidden.'}`;

  return (
    <div className="space-y-16 pt-10">
      <Block
        headingLevel={2}
        rule={false}
        title={
          <>
            Live signal for <span className="font-mono">{fallback.uploaded ? fallback.uploaded.fileName : symbol}</span>
          </>
        }
        subtitle={`${strategy.name || 'The rule'} on ${unit.label.toLowerCase()} bars, replayed with the backtest's engine from the first bar of your chosen years to the latest one.`}
        right={
          !uploaded && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <Button variant="quiet" onClick={() => setPaused((p) => !p)}>
                {paused ? 'Resume updates' : 'Pause updates'}
              </Button>
              <Button
                variant="quiet"
                disabled={paused}
                onClick={() => {
                  manual.current = true;
                  setNonce((x) => x + 1);
                }}
              >
                Check now
              </Button>
              <Button variant="quiet" aria-pressed={alerts} onClick={toggleAlerts} disabled={perm === 'unsupported'} title={perm === 'unsupported' ? 'This browser does not offer notifications' : undefined}>
                {alerts ? 'Turn off alerts' : 'Turn on alerts'}
              </Button>
            </div>
          )
        }
      >
        <p id={ids.status} className="text-sm text-ink-3">
          {status}
        </p>
        {message && (
          <Notice tone="info" title="Alerts are off" className="mt-4">
            {message}
          </Notice>
        )}
        {alerts && (
          <p className="mt-3 max-w-[48rem] text-sm text-ink-3">
            Alerts are on. While this tab stays open, Placebo checks every minute when the tab is in view and every five minutes when it is in the background, and shows a browser
            notification when the position or the signal at the latest close changes. Closing the tab stops them; nothing runs on a server.
          </p>
        )}

        <dl className="mt-8 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2 xl:grid-cols-4">
          <Reading
            label={uploaded ? 'Last price in the file' : 'Latest price'}
            value={`${fmtPrice(price)}${q ? ` ${q.currency}` : ''}`}
            sub={change != null ? `${signedPct(change, 2)} on the previous close` : lastDate}
          />
          <Reading
            label="Position now"
            words
            value={positionWords(state)}
            sub={pos ? `since ${barTime(bars.d[pos.entryIndex], bars.interval)}, ${signedPct(pos.gain, 1)}` : state.ruined ? 'the account has nothing left' : undefined}
          />
          <Reading label={forming ? 'If the bar closed now' : 'The latest close says'} words value={actionWords(state, side)} sub={forming ? `provisional, the ${unit.one} is still trading` : `close of ${lastDate}`} />
          <Reading
            label="Last signal"
            words
            value={ev ? `${ev.kind === 'entry' ? 'Entry' : 'Exit'} ${barTime(bars.d[ev.signalIndex] ?? bars.d[ev.fillIndex], bars.interval)}` : 'None yet'}
            sub={
              ev
                ? `${ev.kind === 'exit' ? `by the ${REASON_WORDS[ev.reason] ?? 'rules'}, ` : ''}filled ${ev.signalIndex === ev.fillIndex ? 'that day' : barTime(bars.d[ev.fillIndex], bars.interval)} at ${fmtPrice(ev.price)}`
                : 'in the chosen years'
            }
          />
        </dl>

        {state.pending && (
          <Notice tone={forming ? 'warn' : 'info'} title={forming ? `Provisional ${state.pending.kind} signal` : `${state.pending.kind === 'entry' ? 'Entry' : 'Exit'} signal at the latest close`} className="mt-8">
            {forming
              ? `If ${symbol} closed at ${fmtPrice(price)}, the rules would ${actionWords(state, side).toLowerCase()}. The ${unit.one} is still trading, so this can change before it closes${
                  q?.session && q.session.end > nowSec && interval !== '1h' ? ` at ${clock(q.session.end, q.timeZone, false)} ${zoneWords(q.timeZone)}` : ''
                }.`
              : `The rules fired on the close of ${lastDate}, so the backtest would ${actionWords(state, side).toLowerCase()}${
                  state.pending.kind === 'exit' && state.pending.reason === 'time' ? ', because the trade has reached its time limit' : ''
                }.`}
                      {forming && interval === '1d' && measured && measured.length >= 3 && (
              <>
                {' '}
                On held-out US stocks and funds over the last two years, {Math.round(measured[0].held * 100)}% of new provisional signals seen after the first hour of trading were still there at the close, and{' '}
                {Math.round(measured[measured.length - 1].held * 100)}% of those seen half an hour before it.{' '}
                <a className="link" href={`${VALIDATION_URL}#live`}>
                  How this was measured
                </a>
                .
              </>
            )}
          </Notice>
        )}

        {pos && (pos.stop || pos.target || pos.barsLeft != null) && (
          <p className="mt-4 max-w-[48rem] text-sm text-ink-3">
            {[
              pos.stop && `The ${pos.stop.kind === 'trailing' ? 'trailing stop' : 'stop loss'} sits at ${fmtPrice(pos.stop.price)} (${signedPct(pos.stop.price / price - 1, 1)} from here)`,
              pos.target && `the profit target at ${fmtPrice(pos.target)} (${signedPct(pos.target / price - 1, 1)})`,
              pos.barsLeft != null && `the time limit closes the trade after ${pos.barsLeft} more ${pos.barsLeft === 1 ? unit.one : unit.many}`,
            ]
              .filter(Boolean)
              .join('; ')
              .replace(/^./, (c) => c.toUpperCase())}
            . Stops and targets act during the {unit.one}, not only at the close.
          </p>
        )}
      </Block>

      <Block headingLevel={2} title="How close each condition is" subtitle={`Each condition on the latest bar, and the close that would change it, ${forming ? `if this ${unit.one} ended there` : `if the next ${unit.one} ended there`}. The search moves only the close (stretching the high or low to reach it), so indicators that use volume or the bar's range can react differently.`}>
        <div className="space-y-10">
        {[
          { rules: entryRules, title: `Entry rules, ${strategy.entry.logic === 'all' ? 'all must hold' : 'any one is enough'}`, matters: !pos },
          { rules: exitRules, title: `Exit rules, ${strategy.exit.logic === 'all' ? 'all must hold' : 'any one is enough'}`, matters: !!pos },
        ].map((g) => (
          <div key={g.title}>
            <h3 className="mb-3 font-semibold text-ink">
              {g.title}
              {g.matters && <span className="ml-2 text-sm font-normal text-ink-3">These decide the next move.</span>}
            </h3>
            <div className="scroll-thin overflow-x-auto" tabIndex={0} role="region" aria-label={`${g.title}, scrollable`}>
            <table className="table-rule min-w-[640px] text-sm">
              <caption className="sr-only">{g.title}</caption>
              <thead>
                <tr>
                  <th scope="col">
                    Rule
                  </th>
                  <th scope="col">
                    On the latest bar
                  </th>
                  <th scope="col">
                    Values
                  </th>
                  <th scope="col">
                    What would change it
                  </th>
                </tr>
              </thead>
              <tbody>
                {g.rules.map((d) => (
                  <tr key={`${d.group}${d.index}`}>
                    <th scope="row" className="text-left font-mono font-normal text-ink">
                      {ruleWords(d)}
                    </th>
                    <td className="text-ink">{d.now ? 'Holds' : 'Does not hold'}</td>
                    <td className="font-mono text-ink-2">{valueWords(d)}</td>
                    <td className="text-ink-2">{flipWords(d, forming, unit.one)}</td>
                  </tr>
                ))}
                {!g.rules.length && (
                  <tr>
                    <td colSpan={4} className="text-ink-3">
                      No conditions in this clause.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </div>
        ))}
        </div>
      </Block>

      {!uploaded && (
        <Block headingLevel={2} title="Watch a basket as well" subtitle="The same rule on every market in a basket, with each market's position and signal. Baskets are checked every five minutes while their markets trade.">
          <div className="max-w-md">
            <Field label="Basket" htmlFor={ids.basket}>
              <select id={ids.basket} className={selectCls} value={basketKey} onChange={(e) => setBasketKey(e.target.value)}>
                <option value="">No basket</option>
                {BASKETS.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {basket && (
            <>
              <p className="mt-3 font-mono text-sm text-ink-3">
                {basketError ??
                  (paused
                    ? 'Updates are paused.'
                    : basketNext
                      ? `Next check at ${localClock(basketNext)}.`
                      : basketRows.some((r) => r.quote)
                        ? 'Checks wait until this tab is shown again.'
                        : `Fetching ${basket.symbols.length} markets, ${PARALLEL} at a time…`)}
              </p>
              <div className="scroll-thin mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="Basket signals table, scrollable">
                <table className="table-rule dense min-w-[720px] whitespace-nowrap text-sm">
                  <caption className="sr-only">For each market in the basket: latest price, change on the previous close, position now, what the latest close says, and the last signal</caption>
                  <thead>
                    <tr>
                      {['Market', 'Price', 'Change', 'Position', 'Latest close says', 'Last signal'].map((h, i) => (
                        <th key={h} scope="col" className={i === 1 || i === 2 ? 'text-right' : 'text-left'}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {basketRows.map((r) => {
                      const b = r.series?.bars;
                      const e = r.state?.lastEvent;
                      const ch = r.quote?.previousClose ? r.quote.price / r.quote.previousClose - 1 : null;
                      return (
                        <tr key={r.symbol}>
                          <th scope="row" className="text-left font-normal">
                            <button type="button" className="link min-h-6 font-mono" onClick={() => onOpen(r.symbol)} title={`Open ${r.symbol} in the backtester`}>
                              {r.symbol}
                            </button>
                          </th>
                          {r.error ? (
                            <td colSpan={5} className="whitespace-normal text-ink-2">
                              {r.error}
                            </td>
                          ) : !r.state || !b || !r.quote ? (
                            <td colSpan={5} className="text-ink-3">
                              Waiting for prices…
                            </td>
                          ) : (
                            <>
                              <td className="text-right font-mono text-ink">{fmtPrice(r.quote.price)}</td>
                              <td className="text-right font-mono text-ink-2">{signedPct(ch, 2)}</td>
                              <td className="text-ink">{positionWords(r.state)}</td>
                              <td className="text-ink">
                                {actionWords(r.state, side)}
                                {r.state.pending && r.series?.forming ? ' (provisional)' : ''}
                              </td>
                              <td className="font-mono text-ink-2">{e ? `${e.kind === 'entry' ? 'Entry' : 'Exit'} ${barTime(b.d[e.signalIndex] ?? b.d[e.fillIndex], b.interval)}` : 'None'}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Block>
      )}

      <Block headingLevel={2} title="How fresh these prices are">
        <div className="max-w-[48rem] space-y-3 text-sm text-ink-2">
          {uploaded ? (
            <p>Uploaded prices are used exactly as they are in the file. Nothing is fetched, so the view stays as it is until you upload a newer file.</p>
          ) : (
            <>
              <p>
                {q?.source === 'finnhub'
                  ? `The last trade comes from Finnhub, which labels its US stock quotes real-time, and this site reuses each answer for up to 15 seconds. The bars come from Yahoo Finance. `
                  : `Prices come from Yahoo Finance through this site's server. Yahoo's quotes can trail the market by up to 15 to 20 minutes depending on the exchange, and this site reuses each answer for up to 30 seconds while the market trades, so treat every price here as delayed. `}
                {q
                  ? `The last trade in this answer was at ${clock(q.time, q.timeZone)} ${zoneWords(q.timeZone)}, ${ago(nowSec - q.time)}${nowSec - q.served > 20 ? `, and the answer itself was prepared ${ago(nowSec - q.served)}` : ''}.`
                  : ''}
              </p>
              <p>This view shows what the rule would do, not advice. Fills in the backtest happen at the next open with your costs added, and a real order may fill elsewhere.</p>
              <div className="border-t border-rule">
                <Disclosure label="How the bars are kept up to date">
                  <div className="space-y-3">
                  <p>
                    {current?.series.history === 'snapshot' ? 'Bars before the last month come from the snapshot bundled with this site' : 'Bars before the last month come from Yahoo Finance'}, and the last{' '}
                    {interval === '1h' ? 'five days of hourly bars are' : 'month of daily bars is'} refreshed with every check. If a dividend or a split has come since the older bars were saved, they are
                    rescaled to today's prices, so the latest price, stops and targets are all on one footing; that is why past fills here can differ slightly from the backtest. A bar that is still trading counts as it stands, so a signal on it is provisional until it closes.
                    {interval === '1wk' || interval === '1mo' ? ` A ${unit.one} counts as finished once its last weekday has closed; market holidays are not known here.` : ''}
                    {endYear != null ? ` The last year in the rule limits only the backtest; this view always runs to the latest bar.` : ''}
                  </p>
                  {q && !q.realtimeConfigured && (
                    <p>This copy of Placebo has no real-time quote provider set up. Whoever runs it can add a free Finnhub key on the server to get real-time prices for US stocks and funds; nothing changes for other markets.</p>
                  )}
                  </div>
                </Disclosure>
              </div>
            </>
          )}
          {uploaded && <p>This view shows what the rule would do, not advice. Fills in the backtest happen at the next open with your costs added, and a real order may fill elsewhere.</p>}
        </div>
      </Block>

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {said}
      </p>
    </div>
  );
}
