import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { tunableParams, type ParamRef, type Strategy } from '../core/strategy';
import { optimize, planAxis, walkForward, type AxisPlan, type OptimizeResult, type WalkForwardResult } from '../core/optimize';
import { OBJECTIVES, type ObjectiveKey, type Stats } from '../core/metrics';
import type { SymbolBars } from '../lib/data';
import type { Theme } from '../lib/theme';
import { dayISO, num, pct } from '../lib/format';
import { Block, Button, Disclosure, Field, Figure, Notice, NumberInput, Progress, TableCaption, ScrollTable, inputCls, selectCls } from './ui';
import { MEASURED, VALIDATION_URL } from './Reliability';

/** Six steps of the petrol ramp, light to dark; steps 4 and 5 take light labels. */
const HM_STEPS = 6;
function sequential(v: number, lo: number, hi: number): { bg: string; fg: string; step: number } {
  if (!Number.isFinite(v)) return { bg: 'transparent', fg: 'var(--ink-3)', step: -1 };
  const t = hi > lo ? (v - lo) / (hi - lo) : 1;
  const step = Math.min(HM_STEPS - 1, Math.max(0, Math.floor(t * HM_STEPS)));
  return { bg: `var(--hm-${step})`, fg: step >= 4 ? 'var(--hm-ink-strong)' : 'var(--hm-ink)', step };
}

const WF_FOLDS = 5;

/** Deflated Sharpe ratio and probability of backtest overfitting, written as findings. */
function OverfitPanel({ res, className }: { res: OptimizeResult; className?: string }) {
  const d = res.deflated;
  const p = res.pbo;
  // Neither check foretold which winners kept working on unseen data (VALIDATION.md), so neither
  // earns a good or bad verdict. The deflated Sharpe ratio is calibrated against luck, so a low one
  // is worth a warning; the overfitting probability did not tell winners apart at all, so it is
  // shown as information only.
  const dTone = Number.isFinite(d.dsr) && d.dsr < 0.5 ? 'warn' : 'info';
  const pTone = 'info';
  return (
    <Block title="Could the winner be luck?" subtitle={`The more settings a search tries, the better its best one looks by chance alone. These two checks allow for the ${res.runs} settings tried here.`} className={className}>
      <div className="grid gap-x-12 gap-y-6 lg:grid-cols-2">
        <Notice
          tone={dTone}
          title={
            !Number.isFinite(d.dsr)
              ? 'Deflated Sharpe ratio not available'
              : d.dsr >= 0.95
                ? 'In-sample Sharpe ratio is above what luck would give'
                : d.dsr >= 0.5
                  ? 'In-sample Sharpe ratio is near what luck would give'
                  : 'In-sample Sharpe ratio is what luck alone would give'
          }
        >
          {Number.isFinite(d.dsr)
            ? `If none of the ${d.trials} settings${d.trials < res.runs ? ` that traded (${res.runs - d.trials} never did)` : ''} had any skill, the best would be expected to reach an annualized Sharpe ratio of about ${num(d.benchmarkAnnual)} in-sample by chance. The deflated Sharpe ratio puts the chance that the winner's true Sharpe ratio is above that at ${pct(d.dsr, 0)}; 95% or more is the usual bar.`
            : 'The winning settings have too few returns to judge.'}
        </Notice>
        <Notice
          tone={pTone}
          title={!p ? 'Probability of overfitting not available' : p.pbo < 0.25 ? 'The winner mostly kept its lead within this history' : p.pbo < 0.5 ? 'The winner sometimes lost its lead within this history' : 'The winner often lost its lead within this history'}
        >
          {p
            ? `The in-sample years were split in half ${p.splits.toLocaleString()} different ways. In ${pct(p.pbo, 0)} of them the setting that did best on one half ranked in the bottom half of all settings on the other. That share is the probability of backtest overfitting; 50% is a coin flip.`
            : 'This needs at least two settings and a few months of in-sample data.'}
        </Notice>
      </div>
      <p className="mt-6 max-w-[48rem] text-sm text-ink-3">
        On shuffled price histories where no setting can have an edge, the plain probability that the winner's Sharpe ratio is above zero passed {MEASURED.naive} of searches at 95%; the deflated
        version passed {MEASURED.deflated}. On later, unseen stretches of real histories, neither check foretold which winners would keep working, so read them as warnings about luck rather than
        forecasts.{' '}
        <a className="link" href={VALIDATION_URL}>
          See the validation
        </a>
      </p>
    </Block>
  );
}

function WalkForwardView({ wf, is, bars, xLabel, yLabel }: { wf: WalkForwardResult; is: Stats; bars: SymbolBars; xLabel: string; yLabel: string }) {
  return (
    <div className="space-y-6">
      <p className="max-w-[48rem] text-ink-2">
        Traded this way, the {wf.folds.length} test stretches together returned {pct(wf.cagr)} a year with a Sharpe ratio of {num(wf.sharpe)} and a deepest fall of {pct(wf.maxDrawdown)}, against an
        in-sample Sharpe ratio of {num(is.sharpe)} for the single best setting. The walk-forward figure is the more realistic of the two, though both are rough guides to what comes next.
      </p>
      <ScrollTable n={4} label="Walk-forward folds table, scrollable" caption={<>Each stretch, the settings chosen on the data before it, and how they did on it.</>}>
        <table className="table-rule min-w-[560px] text-sm">
          <TableCaption n={4} sr>Each stretch, the settings chosen on the data before it, and how they did on it.</TableCaption>
          <thead>
            <tr>
              <th scope="col">
                Fitted on
              </th>
              <th scope="col">
                Traded on
              </th>
              <th scope="col">
                Chosen settings
              </th>
              <th scope="col" className="text-right">
                Sharpe
              </th>
              <th scope="col" className="text-right">
                Return
              </th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {wf.folds.map((f) => (
              <tr key={f.trainEnd}>
                <td className="text-ink">
                  {dayISO(bars.d[f.trainStart]).slice(0, 7)} to {dayISO(bars.d[f.trainEnd - 1]).slice(0, 7)}
                </td>
                <td className="text-ink">
                  {dayISO(bars.d[f.trainEnd]).slice(0, 7)} to {dayISO(bars.d[f.testEnd - 1]).slice(0, 7)}
                </td>
                <td className="font-sans text-ink-2">
                  {xLabel} {f.x}
                  {f.y != null ? `, ${yLabel} ${f.y}` : ''}
                </td>
                <td className="text-right text-ink">{num(f.test.sharpe)}</td>
                <td className="text-right text-ink">{pct(f.test.totalReturn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}

interface AxisState {
  id: string;
  from: number;
  to: number;
  step: number;
}

export function Optimizer({ bars, strategy, start, end, onApply, theme }: { bars: SymbolBars; strategy: Strategy; start: number; end: number; onApply: (s: Strategy) => void; theme: Theme }) {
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
  const [wf, setWf] = useState<{ result: WalkForwardResult | null; key: string } | null>(null);
  const [wfRunning, setWfRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const cancel = useRef({ cancelled: false });
  const ids = { objective: useId(), split: useId(), min: useId(), blocked: useId(), best: useId() };

  // re-seed axes when the strategy structure changes
  const sig = refs.map((r) => r.id).join('|');
  useEffect(() => {
    if (!refs.length) return;
    setX((prev) => (prev && refs.some((r) => r.id === prev.id) ? prev : suggest(refs[0].id)));
    setY((prev) => (prev && refs.some((r) => r.id === prev.id) ? prev : refs[1] ? suggest(refs[1].id) : null));
    setRes(null);
    setWf(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  // A sweep belongs to one market and date range; drop it when either changes.
  useEffect(() => {
    setRes(null);
    setWf(null);
  }, [bars, start, end]);

  void theme; // cells read CSS variables, so a theme change needs no recompute

  if (!refs.length)
    return (
      <Block title="Optimize and validate" className="pt-10" headingLevel={2} rule={false}>
        <p className="max-w-[46rem] text-ink-2">
          There is nothing to tune yet. Add an indicator, a numeric threshold or a stop to the rule and its settings will show up here as parameters you can sweep.
        </p>
      </Block>
    );
  if (!x) return null;

  const refOf = (id: string) => refs.find((r) => r.id === id);
  const plan = (a: AxisState) => planAxis(a.from, a.to, a.step, 25, refOf(a.id)?.step ?? 0);
  const xPlan = plan(x);
  const yPlan = y ? plan(y) : null;
  const xVals = xPlan.values;
  const yVals = yPlan ? yPlan.values : null;
  const total = xVals.length * (yVals?.length ?? 1);
  const blocked = xPlan.problem ? `First parameter: ${xPlan.problem}` : yPlan?.problem ? `Second parameter: ${yPlan.problem}` : null;
  const split = Math.round(start + (end - start) * (isFrac / 100));
  const label = (id: string) => refs.find((r) => r.id === id)?.label ?? '';
  const objectiveLabel = OBJECTIVES.find((o) => o.key === objective)!.label;

  const run = async () => {
    setRunning(true);
    setError(null);
    setProgress(0);
    setAnnounce(`Running ${total} backtests.`);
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
      setAnnounce(`Finished ${r.runs} backtests. Best in-sample ${objectiveLabel} at ${label(x.id)} ${r.best.x}${y && r.best.y != null ? ` and ${label(y.id)} ${r.best.y}` : ''}.`);
    } catch (e) {
      if ((e as Error).message !== 'cancelled') {
        setError((e as Error).message);
        setAnnounce('');
      } else setAnnounce('Optimization stopped.');
    } finally {
      setRunning(false);
    }
  };

  const wfKey = JSON.stringify([x, y, objective, minTrades, xVals, yVals]);
  const runWalkForward = async () => {
    setWfRunning(true);
    setError(null);
    setProgress(0);
    setAnnounce(`Running a walk-forward check with ${total * WF_FOLDS} backtests.`);
    cancel.current = { cancelled: false };
    try {
      const r = await walkForward(bars, strategy, {
        x: { ref: refs.find((r) => r.id === x.id)!, values: xVals },
        y: y && yVals ? { ref: refs.find((r) => r.id === y.id)!, values: yVals } : null,
        objective,
        start,
        end,
        folds: WF_FOLDS,
        minTrades,
        onProgress: (d, t) => setProgress(d / t),
        signal: cancel.current,
      });
      setWf({ result: r, key: wfKey });
      setAnnounce(r ? `Walk-forward check finished. Sharpe ratio across the test stretches ${num(r.sharpe)}.` : 'The range is too short for a walk-forward check.');
    } catch (e) {
      if ((e as Error).message !== 'cancelled') setError((e as Error).message);
      setAnnounce((e as Error).message === 'cancelled' ? 'Walk-forward check stopped.' : '');
    } finally {
      setWfRunning(false);
    }
  };
  const busy = running || wfRunning;

  const finite = res ? res.cells.filter((c) => Number.isFinite(c.score)).map((c) => c.score) : [];
  const range = { lo: finite.length ? Math.min(...finite) : 0, hi: finite.length ? Math.max(...finite) : 1 };
  const verdict = ((): { tone: 'good' | 'warn' | 'bad'; title: string; text: string } | null => {
    if (!res?.outOfSample) return null;
    const is = res.inSample;
    const oos = res.outOfSample;
    const kept = is.sharpe > 0 ? oos.sharpe / is.sharpe : 0;
    if (oos.trades < 5)
      return {
        tone: 'warn',
        title: 'Too few out-of-sample trades',
        text: `The best settings made only ${oos.trades} trade${oos.trades === 1 ? '' : 's'} on the held-out data, which is too few to judge. Use a longer history or a smaller in-sample share.`,
      };
    const trailNote = oos.cagr < oos.buyHoldCagr ? ` It still trailed buy and hold over that stretch (${pct(oos.cagr)} against ${pct(oos.buyHoldCagr)} a year).` : '';
    if (oos.totalReturn > 0 && kept >= 0.5)
      return {
        tone: 'good',
        title: 'Held up on unseen data',
        text:
          kept >= 1
            ? `On data the optimizer never saw, the Sharpe ratio was ${num(oos.sharpe)}, against ${num(is.sharpe)} in-sample.${trailNote}`
            : `On data the optimizer never saw, the strategy kept ${pct(kept, 0)} of its in-sample Sharpe ratio.${trailNote}`,
      };
    return {
      tone: 'bad',
      title: 'Fell apart on unseen data',
      text: `Out of sample the strategy kept only ${pct(Math.max(kept, 0), 0)} of its in-sample Sharpe ratio, so the best settings are probably fitted to the past rather than to a lasting pattern.`,
    };
  })();

  return (
    <div className="space-y-16 pt-10">
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <Block
        headingLevel={2}
        rule={false}
        title="Parameter sweep"
        subtitle="Every combination is backtested on the earlier, in-sample years only. The winner is then run once on the later years the search never touched, which is the number to believe."
      >
        <div className="grid gap-x-10 gap-y-8 lg:grid-cols-3">
          <AxisEditor label="First parameter" value={x} plan={xPlan} onChange={(a) => a && setX(a)} refs={refs} strategy={strategy} suggest={suggest} />
          <AxisEditor label="Second parameter" value={y} plan={yPlan} onChange={setY} allowNone refs={refs} strategy={strategy} suggest={suggest} />
          <div>
            <Field label="Optimize for" htmlFor={ids.objective}>
              <select id={ids.objective} className={selectCls} value={objective} onChange={(e) => setObjective(e.target.value as ObjectiveKey)}>
                {OBJECTIVES.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="mt-4 border-t border-rule">
              <Disclosure label="Split and minimum trades" value={`${isFrac} / ${100 - isFrac}`}>
                <Field label={`In-sample ${isFrac}%, out-of-sample ${100 - isFrac}%`} htmlFor={ids.split} hint="The earlier part of the history is used to choose the settings; the later part tests them.">
                  <input id={ids.split} type="range" min={50} max={90} step={5} value={isFrac} onChange={(e) => setIsFrac(+e.target.value)} className="h-6 w-full accent-[var(--brand)]" />
                </Field>
                <p className="mt-2 font-mono text-sm text-ink-3">
                  in-sample {dayISO(bars.d[start])} to {dayISO(bars.d[split - 1])}
                  <br />
                  unseen {dayISO(bars.d[split])} to {dayISO(bars.d[end - 1])}
                </p>
                <Field className="mt-4" label="Minimum trades" htmlFor={ids.min} hint="Combinations with fewer in-sample trades than this are disqualified and shown as a dot.">
                  <NumberInput block id={ids.min} className={`${inputCls} font-mono`} value={minTrades} min={0} max={10_000} integer describe="a number of trades" onChange={setMinTrades} />
                </Field>
              </Disclosure>
            </div>
          </div>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          {busy ? (
            <Button onClick={() => (cancel.current.cancelled = true)}>Stop</Button>
          ) : (
            <Button variant="primary" onClick={run} disabled={!!blocked} aria-describedby={blocked ? ids.blocked : undefined}>
              {blocked ? 'Run the sweep' : `Run ${total} backtests`}
            </Button>
          )}
          {!busy && blocked && (
            <span id={ids.blocked} className="text-sm text-bad">
              {blocked}
            </span>
          )}
          {busy && <Progress value={progress} label={wfRunning ? 'Walk-forward progress' : 'Optimization progress'} />}
          {!busy && !res && !blocked && <span className="text-sm text-ink-3">Larger grids take a few seconds, and you can keep editing meanwhile.</span>}
        </div>
        {error && (
          <Notice tone="bad" title="The sweep failed" role="alert" className="mt-6">
            {error}
          </Notice>
        )}
      </Block>

      {res && (
        <div className={`grid gap-x-16 gap-y-16 xl:grid-cols-[minmax(0,1fr)_320px] ${running ? 'opacity-60' : ''}`}>
          <Figure
            n={4}
            headingLevel={2}
            title={`In-sample ${/^(Sharpe|Sortino|Calmar|CAGR)/.test(objectiveLabel) ? objectiveLabel : objectiveLabel.toLowerCase()} for each setting`}
            caption="Darker is better. Select a cell to load those settings into the rule. A broad area of good results is more trustworthy than a single dark cell."
          >
            <Heatmap
              res={res}
              range={range}
              xLabel={label(x.id)}
              yLabel={y ? label(y.id) : ''}
              onPick={(cell) => {
                let s = refs.find((r) => r.id === x.id)!.set(strategy, cell.x);
                if (y && cell.y != null) s = refs.find((r) => r.id === y.id)!.set(s, cell.y);
                onApply(s);
              }}
            />
          </Figure>
          <section aria-labelledby={ids.best} className="min-w-0">
            <h2 id={ids.best} className="border-t border-ink pb-5 pt-3 text-base font-semibold text-ink">
              The best setting
            </h2>
            <p className="font-mono text-ink">
              {label(x.id)} {res.best.x}
              {y && res.best.y != null && (
                <>
                  <br />
                  {label(y.id)} {res.best.y}
                </>
              )}
            </p>
            {verdict && (
              <Notice tone={verdict.tone} title={verdict.title} className="mt-5">
                {verdict.text}
              </Notice>
            )}
            <CompareTable is={res.inSample} oos={res.outOfSample} />
            <dl className="mt-4 text-sm">
              <div className="flex justify-between gap-4 border-b border-rule py-2">
                <dt className="text-ink-2">Neighbours’ score as a share of the best</dt>
                <dd className="font-mono text-ink">{pct(res.stability, 0)}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-rule py-2">
                <dt className="text-ink-2">Settings that made money in-sample</dt>
                <dd className="font-mono text-ink">{pct(res.profitableShare, 0)}</dd>
              </div>
            </dl>
            <Button className="mt-5" onClick={() => onApply(res.bestStrategy)}>
              Use the best setting
            </Button>
          </section>
          <OverfitPanel res={res} className="xl:col-span-2" />
        </div>
      )}

      {res && (
        <Block
          headingLevel={2}
          title="Walk-forward check"
          subtitle={`The range is cut into ${WF_FOLDS + 1} equal stretches. For each of the last ${WF_FOLDS}, the same grid is fitted on everything before it and the winner is traded on that stretch only, the way you would re-tune a rule over time.`}
        >
          {wf && wf.key === wfKey ? (
            wf.result ? (
              <WalkForwardView wf={wf.result} is={res.inSample} bars={bars} xLabel={label(x.id)} yLabel={y ? label(y.id) : ''} />
            ) : (
              <p className="text-ink-2">The selected range is too short to cut into {WF_FOLDS + 1} stretches of useful length. Choose a wider range of years.</p>
            )
          ) : (
            <div className="flex flex-col items-start gap-3">
              <Button onClick={runWalkForward} disabled={busy || !!blocked}>
                Run {total * WF_FOLDS} backtests
              </Button>
              <p className="max-w-[46rem] text-sm text-ink-3">
                Every test day comes after the data its settings were chosen on. On the validation tickers this removed most of the in-sample winner's optimism on average, though for any single search
                it was no more precise.
              </p>
            </div>
          )}
        </Block>
      )}
    </div>
  );
}

function AxisEditor({
  label,
  value,
  plan,
  onChange,
  allowNone,
  refs,
  strategy,
  suggest,
}: {
  label: string;
  value: AxisState | null;
  plan: AxisPlan | null;
  onChange: (a: AxisState | null) => void;
  allowNone?: boolean;
  refs: ParamRef[];
  strategy: Strategy;
  suggest: (id: string) => AxisState;
}) {
  const id = useId();
  const noteId = useId();
  const v = plan?.values ?? [];
  return (
    <div className="space-y-4">
      <Field label={label} htmlFor={id}>
        <select id={id} className={selectCls} value={value?.id ?? ''} onChange={(e) => onChange(e.target.value ? suggest(e.target.value) : null)}>
          {allowNone && <option value="">None, sweep one parameter</option>}
          {refs.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label} (now {r.get(strategy)})
            </option>
          ))}
        </select>
      </Field>
      {value && (
        <>
          <div className="grid grid-cols-3 gap-3">
            {(['from', 'to', 'step'] as const).map((k) => (
              <label key={k} className="block">
                <span className="mb-1 block text-sm capitalize text-ink-3">{k}</span>
                <NumberInput
                  block
                  className={`${inputCls} font-mono`}
                  value={value[k]}
                  min={k === 'step' ? 0 : -Infinity}
                  onChange={(n) => onChange({ ...value, [k]: n })}
                  aria-label={`${label}: ${k}`}
                  aria-describedby={noteId}
                />
              </label>
            ))}
          </div>
          <p id={noteId} className={`text-sm ${plan?.problem ? 'text-bad' : 'text-ink-3'}`}>
            {plan?.problem
              ? plan.problem
              : v.length === 1
                ? `One value: ${v[0]}.`
                : `${v.length} values from ${v[0]} to ${v[v.length - 1]}${plan?.widenedStep != null ? `, in steps of ${plan.widenedStep}. The step was widened so the grid stays within 25 values per parameter.` : '.'}`}
          </p>
        </>
      )}
    </div>
  );
}

function CompareTable({ is, oos }: { is: Stats; oos: Stats | null }) {
  const rows: [string, (s: Stats) => string][] = [
    ['Annual return', (s) => pct(s.cagr)],
    ['Sharpe ratio', (s) => num(s.sharpe)],
    ['Deepest fall', (s) => pct(s.maxDrawdown)],
    ['Trades', (s) => String(s.trades)],
    ['Win rate', (s) => pct(s.winRate, 0)],
    ['Profit factor', (s) => num(s.profitFactor)],
    ['Buy and hold, annual', (s) => pct(s.buyHoldCagr)],
  ];
  return (
    <table className="table-rule dense mt-6 text-sm">
      <TableCaption n={3}>The best setting on the years it was chosen on, and on the unseen years after them.</TableCaption>
      <thead>
        <tr>
          <td />
          <th scope="col" className="text-right">
            In-sample
          </th>
          <th scope="col" className="text-right">
            Unseen
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, f]) => (
          <tr key={k}>
            <th scope="row" className="text-left font-normal text-ink-2">
              {k}
            </th>
            <td className="text-right font-mono text-ink-2">{f(is)}</td>
            <td className="text-right font-mono text-ink">{oos ? f(oos) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Cell = OptimizeResult['cells'][number];

function Heatmap({
  res,
  range,
  xLabel,
  yLabel,
  onPick,
}: {
  res: OptimizeResult;
  range: { lo: number; hi: number };
  xLabel: string;
  yLabel: string;
  onPick: (c: Cell) => void;
}) {
  const [hover, setHover] = useState<Cell | null>(null);
  const cols = res.xValues.length;
  const rows = res.yValues ?? [null];
  // Cells stretch to the panel width. Numbers print only when a cell is wide enough for
  // "0.00" in the mono face (about 34px); otherwise color carries it and the readout,
  // the cell's accessible name and the summary table give the figures.
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const showText = cols <= 12 && (width === 0 || (width - 40) / cols >= 34);
  const describe = (c: Cell) =>
    `${xLabel} ${c.x}${c.y != null ? `, ${yLabel} ${c.y}` : ''}: ${Number.isFinite(c.score) ? `score ${num(c.score)}, CAGR ${pct(c.stats.cagr)}, max drawdown ${pct(c.stats.maxDrawdown)}, ${c.stats.trades} trades` : `disqualified with ${c.stats.trades} trades`}`;
  const byKey = useMemo(() => new Map(res.cells.map((c) => [`${c.x}|${c.y}`, c])), [res]);

  return (
    <div>
      <p className="mb-4 min-h-10 font-mono text-sm text-ink-3" aria-hidden="true">
        {hover ? describe(hover) + (hover === res.best ? ' (best)' : '') : 'Point at, tap or focus a cell for its numbers.'}
      </p>
      <div className="flex">
        {res.yValues && (
          <div className="flex w-6 shrink-0 items-center justify-center">
            <span className="-rotate-90 whitespace-nowrap text-sm text-ink-3">{yLabel}</span>
          </div>
        )}
        <div ref={wrap} className="scroll-thin min-w-0 flex-1 overflow-x-auto pb-1">
          <table className="w-full table-fixed border-separate" style={{ borderSpacing: 2, minWidth: cols * 26 + 40, maxWidth: cols * 72 + 40 }}>
            <caption className="sr-only">
              In-sample score for each combination of {xLabel}
              {res.yValues ? ` and ${yLabel}` : ''}. Each cell is a button that loads those settings.
            </caption>
            <tbody>
              {[...rows].reverse().map((yv) => (
                <tr key={String(yv)}>
                  {res.yValues && (
                    <th scope="row" className="w-10 pr-2 text-right font-mono text-tick font-normal text-ink-3">
                      {yv}
                    </th>
                  )}
                  {res.xValues.map((xv) => {
                    const cell = byKey.get(`${xv}|${yv}`)!;
                    const isBest = cell === res.best;
                    const { bg, fg } = sequential(cell.score, range.lo, range.hi);
                    return (
                      <td key={xv} className="p-0">
                        <button
                          type="button"
                          onMouseEnter={() => setHover(cell)}
                          onMouseLeave={() => setHover(null)}
                          onFocus={() => setHover(cell)}
                          onBlur={() => setHover(null)}
                          onClick={() => onPick(cell)}
                          aria-label={`${describe(cell)}${isBest ? ', best' : ''}. Load these settings.`}
                          className={`block h-9 w-full min-w-6 rounded px-0.5 text-center font-mono text-tick transition-shadow duration-150 hover:ring-2 hover:ring-ink ${isBest ? 'ring-2 ring-ink ring-offset-2 ring-offset-paper' : ''} ${Number.isFinite(cell.score) ? '' : 'border border-rule'}`}
                          style={{ background: bg, color: fg }}
                        >
                          {!Number.isFinite(cell.score) ? '·' : showText ? num(cell.score, Math.abs(cell.score) >= 10 ? 0 : 2) : ''}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                {res.yValues && <td className="w-10" />}
                {res.xValues.map((xv) => (
                  <th key={xv} scope="col" className="pt-2 font-mono text-tick font-normal text-ink-3">
                    {xv}
                  </th>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="mt-1 text-center text-sm text-ink-3">{xLabel}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-3">
        <span className="font-mono">{num(range.lo)}</span>
        <span aria-hidden="true" className="flex gap-0.5">
          {Array.from({ length: HM_STEPS }, (_, i) => (
            <span key={i} className="h-3 w-6 rounded-sm" style={{ background: `var(--hm-${i})` }} />
          ))}
        </span>
        <span className="font-mono">{num(range.hi)}</span>
      </div>
      <p className="mt-2 text-sm text-ink-3">A dot marks a setting with too few trades. The outlined cell is the best.</p>
    </div>
  );
}
