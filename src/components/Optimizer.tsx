import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Play, Square, TriangleAlert } from 'lucide-react';
import { tunableParams, type ParamRef, type Strategy } from '../core/strategy';
import { axisValues, optimize, type OptimizeResult } from '../core/optimize';
import { OBJECTIVES, type ObjectiveKey, type Stats } from '../core/metrics';
import type { SymbolBars } from '../lib/data';
import { dayISO, num, pct } from '../lib/format';
import { Button, Card, Field, inputCls } from './ui';

/** Diverging red (negative) ↔ gray (0) ↔ blue (positive). */
function divColor(v: number, maxAbs: number): string {
  if (!Number.isFinite(v)) return '#262626';
  const t = Math.min(1, Math.abs(v) / (maxAbs || 1));
  const from = [56, 56, 56];
  const to = v >= 0 ? [37, 125, 224] : [220, 60, 61];
  return `rgb(${from.map((f, i) => Math.round(f + (to[i] - f) * t)).join(',')})`;
}

interface AxisState {
  id: string;
  from: number;
  to: number;
  step: number;
}

export function Optimizer({ bars, strategy, start, end, onApply }: { bars: SymbolBars; strategy: Strategy; start: number; end: number; onApply: (s: Strategy) => void }) {
  const refs = useMemo(() => tunableParams(strategy), [strategy]);
  const suggest = (id: string): AxisState => {
    const r = refs.find((x) => x.id === id) ?? refs[0];
    const cur = r.get(strategy);
    const span = Math.max(r.step * 4, Math.abs(cur) * 0.6);
    const step = r.step >= 1 ? Math.max(1, Math.round(span / 5)) : +(span / 5).toFixed(2) || r.step;
    return { id: r.id, from: +Math.max(r.min, cur - span).toFixed(2), to: +Math.min(r.max, cur + span).toFixed(2), step };
  };
  const [x, setX] = useState<AxisState | null>(null);
  const [y, setY] = useState<AxisState | null>(null);
  const [objective, setObjective] = useState<ObjectiveKey>('sharpe');
  const [isFrac, setIsFrac] = useState(70);
  const [minTrades, setMinTrades] = useState(5);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [res, setRes] = useState<OptimizeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef({ cancelled: false });

  // re-seed axes when the strategy structure changes
  const sig = refs.map((r) => r.id).join('|');
  useEffect(() => {
    if (!refs.length) return;
    setX((prev) => (prev && refs.some((r) => r.id === prev.id) ? prev : suggest(refs[0].id)));
    setY((prev) => (prev && refs.some((r) => r.id === prev.id) ? prev : refs[1] ? suggest(refs[1].id) : null));
    setRes(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  if (!refs.length) return <Card title="Optimize">Add an indicator, threshold or risk rule to your strategy to get tunable parameters.</Card>;
  if (!x) return null;

  const xVals = axisValues(x.from, x.to, x.step);
  const yVals = y ? axisValues(y.from, y.to, y.step) : null;
  const total = xVals.length * (yVals?.length ?? 1);
  const split = Math.round(start + (end - start) * (isFrac / 100));

  const run = async () => {
    setRunning(true);
    setError(null);
    setProgress(0);
    cancel.current = { cancelled: false };
    try {
      const r = await optimize(bars, strategy, {
        x: { ref: refs.find((r) => r.id === x.id)!, values: xVals },
        y: y && yVals ? { ref: refs.find((r) => r.id === y.id)!, values: yVals } : null,
        objective,
        start,
        end,
        inSampleFraction: isFrac / 100,
        minTrades,
        onProgress: (d, t) => setProgress(d / t),
        signal: cancel.current,
      });
      setRes(r);
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const maxAbs = res ? Math.max(...res.cells.filter((c) => Number.isFinite(c.score)).map((c) => Math.abs(c.score)), 1e-9) : 1;
  const verdict = ((): { ok: boolean | null; text: string } | null => {
    if (!res?.outOfSample) return null;
    const is = res.inSample;
    const oos = res.outOfSample;
    const kept = is.sharpe > 0 ? oos.sharpe / is.sharpe : 0;
    if (oos.trades < 5)
      return { ok: null, text: `Only ${oos.trades} out-of-sample trade${oos.trades === 1 ? '' : 's'}. That's too few to judge. Use a longer history or a smaller in-sample share.` };
    const trailNote = oos.cagr < oos.buyHoldCagr ? ` It still trailed buy & hold (${pct(oos.cagr)} vs ${pct(oos.buyHoldCagr)} CAGR).` : '';
    if (oos.totalReturn > 0 && kept >= 0.5)
      return {
        ok: true,
        text:
          kept >= 1
            ? `Held up out-of-sample: Sharpe ${num(oos.sharpe)} on unseen data vs ${num(is.sharpe)} in-sample.${trailNote}`
            : `Held up out-of-sample: kept ${pct(kept, 0)} of its in-sample Sharpe on data the optimizer never saw.${trailNote}`,
      };
    return { ok: false, text: `Degraded out-of-sample (kept ${pct(Math.max(kept, 0), 0)} of in-sample Sharpe). The best parameters are probably curve-fit to the past.` };
  })();

  return (
    <div className="space-y-4">
      <Card title="Parameter sweep" subtitle="Grid search on the in-sample window only, then the winner is validated on unseen out-of-sample data.">
        <div className="grid gap-3 lg:grid-cols-3">
          <AxisEditor label="X parameter" value={x} onChange={(a) => a && setX(a)} refs={refs} strategy={strategy} suggest={suggest} />
          <AxisEditor label="Y parameter (optional)" value={y} onChange={setY} allowNone refs={refs} strategy={strategy} suggest={suggest} />
          <div className="space-y-2 rounded-lg border border-line bg-bg/50 p-3">
            <Field label="Optimize for">
              <select className={inputCls} value={objective} onChange={(e) => setObjective(e.target.value as ObjectiveKey)}>
                {OBJECTIVES.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`In-sample ${isFrac}% · out-of-sample ${100 - isFrac}%`} hint="The first part of history is used to pick parameters; the rest tests them honestly.">
              <input type="range" min={50} max={90} step={5} value={isFrac} onChange={(e) => setIsFrac(+e.target.value)} className="w-full" />
            </Field>
            <p className="text-[11px] text-ink-3">
              IS {dayISO(bars.d[start])} → {dayISO(bars.d[split - 1])} · OOS {dayISO(bars.d[split])} → {dayISO(bars.d[end - 1])}
            </p>
            <Field label="Min trades" hint="Combinations with fewer in-sample trades are disqualified.">
              <input type="number" className={inputCls} value={minTrades} min={0} onChange={(e) => setMinTrades(Math.max(0, +e.target.value))} />
            </Field>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          {running ? (
            <Button onClick={() => (cancel.current.cancelled = true)}>
              <Square size={14} /> Stop
            </Button>
          ) : (
            <Button variant="primary" onClick={run}>
              <Play size={14} /> Run {total} backtests
            </Button>
          )}
          {running && (
            <div className="flex flex-1 items-center gap-2 text-xs text-ink-2">
              <Loader2 size={14} className="animate-spin" />
              <div className="h-1.5 flex-1 rounded bg-bg">
                <div className="h-1.5 rounded bg-s1 transition-all" style={{ width: `${progress * 100}%` }} />
              </div>
              {Math.round(progress * 100)}%
            </div>
          )}
          {error && <span className="text-xs text-[#eb6263]">{error}</span>}
        </div>
      </Card>

      {res && (
        <>
          <div className="grid gap-4 xl:grid-cols-5">
            <Card
              title={`In-sample ${OBJECTIVES.find((o) => o.key === objective)!.label} by parameter`}
              subtitle="Blue is better, red is losing, and gray is near zero. Click a cell to load those parameters. Broad blue plateaus are robust; isolated spikes are luck."
              className="xl:col-span-3"
            >
              <Heatmap res={res} maxAbs={maxAbs} xLabel={refs.find((r) => r.id === x.id)?.label ?? ''} yLabel={y ? (refs.find((r) => r.id === y.id)?.label ?? '') : ''} onPick={(cell) => {
                let s = refs.find((r) => r.id === x.id)!.set(strategy, cell.x);
                if (y && cell.y != null) s = refs.find((r) => r.id === y.id)!.set(s, cell.y);
                onApply(s);
              }} />
            </Card>
            <Card title="Best parameters: in-sample vs. out-of-sample" className="xl:col-span-2">
              {verdict && (
                <div
                  className={`mb-3 flex items-start gap-2 rounded-lg border p-2.5 text-xs ${verdict.ok ? 'border-good/40 bg-good/5' : verdict.ok === null ? 'border-s4/40 bg-s4/5' : 'border-[#dc3c3d]/40 bg-[#dc3c3d]/5'}`}
                >
                  {verdict.ok ? (
                    <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-good" />
                  ) : (
                    <TriangleAlert size={14} className={`mt-0.5 shrink-0 ${verdict.ok === null ? 'text-s4' : 'text-[#eb6263]'}`} />
                  )}
                  <span>{verdict.text}</span>
                </div>
              )}
              <p className="mb-2 font-mono text-xs text-ink-2">
                {refs.find((r) => r.id === x.id)?.label} = <span className="text-ink">{res.best.x}</span>
                {y && res.best.y != null && (
                  <>
                    <br />
                    {refs.find((r) => r.id === y.id)?.label} = <span className="text-ink">{res.best.y}</span>
                  </>
                )}
              </p>
              <CompareTable is={res.inSample} oos={res.outOfSample} />
              <dl className="mt-3 space-y-1 text-xs">
                <div className="flex justify-between">
                  <dt className="text-ink-2" title="Average neighbour score ÷ best score">
                    Parameter stability
                  </dt>
                  <dd className="font-mono">{pct(res.stability, 0)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-2">Profitable combinations (in-sample)</dt>
                  <dd className="font-mono">{pct(res.profitableShare, 0)}</dd>
                </div>
              </dl>
              <Button variant="primary" className="mt-3 w-full" onClick={() => onApply(res.bestStrategy)}>
                Apply best parameters
              </Button>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function AxisEditor({ label, value, onChange, allowNone, refs, strategy, suggest }: { label: string; value: AxisState | null; onChange: (a: AxisState | null) => void; allowNone?: boolean; refs: ParamRef[]; strategy: Strategy; suggest: (id: string) => AxisState }) {
return (
  <div className="space-y-2 rounded-lg border border-line bg-bg/50 p-3">
    <Field label={label}>
      <select className={inputCls} value={value?.id ?? ''} onChange={(e) => onChange(e.target.value ? suggest(e.target.value) : null)}>
        {allowNone && <option value="">None (1-D sweep)</option>}
        {refs.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label} (now {r.get(strategy)})
          </option>
        ))}
      </select>
    </Field>
    {value && (
      <div className="grid grid-cols-3 gap-2">
        {(['from', 'to', 'step'] as const).map((k) => (
          <Field key={k} label={k}>
            <input type="number" step="any" className={inputCls} value={value[k]} onChange={(e) => onChange({ ...value, [k]: +e.target.value })} />
          </Field>
        ))}
      </div>
    )}
  </div>
);
}

function CompareTable({ is, oos }: { is: Stats; oos: Stats | null }) {
  const rows: [string, (s: Stats) => string][] = [
    ['CAGR', (s) => pct(s.cagr)],
    ['Sharpe', (s) => num(s.sharpe)],
    ['Max drawdown', (s) => pct(s.maxDrawdown)],
    ['Trades', (s) => String(s.trades)],
    ['Win rate', (s) => pct(s.winRate, 0)],
    ['Profit factor', (s) => num(s.profitFactor)],
    ['Buy & hold CAGR', (s) => pct(s.buyHoldCagr)],
  ];
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-line text-[11px] uppercase tracking-wide text-ink-2">
          <th className="py-1.5 text-left font-medium" />
          <th className="py-1.5 text-right font-medium">In-sample</th>
          <th className="py-1.5 text-right font-medium">Out-of-sample</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, f]) => (
          <tr key={k} className="border-b border-line/40 last:border-0">
            <td className="py-1.5 text-ink-2">{k}</td>
            <td className="py-1.5 text-right font-mono text-ink-2">{f(is)}</td>
            <td className="py-1.5 text-right font-mono">{oos ? f(oos) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Heatmap({ res, maxAbs, xLabel, yLabel, onPick }: { res: OptimizeResult; maxAbs: number; xLabel: string; yLabel: string; onPick: (c: OptimizeResult['cells'][number]) => void }) {
  const [hover, setHover] = useState<OptimizeResult['cells'][number] | null>(null);
  const cols = res.xValues.length;
  const rows = res.yValues ?? [null];
  const showText = cols <= 12;
  return (
    <div>
      <div className="mb-2 h-8 text-xs text-ink-2">
        {hover ? (
          <span className="font-mono">
            x={hover.x}
            {hover.y != null && ` · y=${hover.y}`} · score {num(hover.score)} · CAGR {pct(hover.stats.cagr)} · max DD {pct(hover.stats.maxDrawdown)} · {hover.stats.trades} trades
          </span>
        ) : (
          'Hover a cell for details'
        )}
      </div>
      <div className="flex">
        {res.yValues && (
          <div className="flex w-6 items-center justify-center">
            <span className="-rotate-90 whitespace-nowrap text-[11px] text-ink-3">{yLabel}</span>
          </div>
        )}
        <div className="min-w-0 flex-1 overflow-x-auto">
          <table className="border-separate" style={{ borderSpacing: 2 }}>
            <tbody>
              {[...rows].reverse().map((yv) => (
                <tr key={String(yv)}>
                  {res.yValues && <th className="pr-1 text-right font-mono text-[10px] font-normal text-ink-2">{yv}</th>}
                  {res.xValues.map((xv) => {
                    const cell = res.cells.find((c) => c.x === xv && c.y === yv)!;
                    const isBest = cell === res.best;
                    return (
                      <td
                        key={xv}
                        onMouseEnter={() => setHover(cell)}
                        onMouseLeave={() => setHover(null)}
                        onClick={() => onPick(cell)}
                        className={`h-9 min-w-10 cursor-pointer rounded text-center font-mono text-[10px] text-white hover:outline-2 hover:outline-ink ${isBest ? 'outline-2 outline-[#efefef]' : ''}`}
                        style={{ background: divColor(cell.score, maxAbs) }}
                      >
                        {showText ? (Number.isFinite(cell.score) ? num(cell.score, Math.abs(cell.score) >= 10 ? 0 : 2) : '·') : ''}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                {res.yValues && <th />}
                {res.xValues.map((xv) => (
                  <th key={xv} className="pt-1 font-mono text-[10px] font-normal text-ink-2">
                    {xv}
                  </th>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="mt-1 text-center text-[11px] text-ink-3">{xLabel}</p>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-3">
        <span>worse</span>
        <div className="h-2 w-40 rounded" style={{ background: `linear-gradient(90deg, ${divColor(-1, 1)}, ${divColor(0, 1)}, ${divColor(1, 1)})` }} />
        <span>better</span>
        <span className="ml-3">· = disqualified (too few trades)</span>
      </div>
    </div>
  );
}
