import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { INDICATORS, INDICATOR_MAP, isIndicatorId } from '../core/indicators';
import { TEMPLATES, type Comparator, type Condition, type Operand, type RuleGroup, type Strategy } from '../core/strategy';
import { unitOf } from '../core/timeframe';
import { checkStrategy, LIMITS } from '../lib/validate';
import { Button, Disclosure, Field, Hint, NumberInput, Popover } from './ui';

/** Lower-case the first word unless it is a name or an abbreviation ("Wilder's", "MACD"). */
const lowerFirst = (t: string) => (/^([A-Z][a-z]+'s|[A-Z]{2,})/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
import { PLACEBO_RUNS } from './PlaceboTest';

export type BuilderMessage = { tone: 'good' | 'warn' | 'bad'; title: string; text: string };

const COMPARE: Record<Comparator, string> = {
  gt: 'is above',
  lt: 'is below',
  crossesAbove: 'crosses above',
  crossesBelow: 'crosses below',
};

/** How an operand reads inside a sentence: "RSI(2)", "SMA(200)", "the close", "BB(20, 2) lower". */
export function operandText(o: Operand): string {
  if (o.type === 'number') return String(o.value);
  if (o.type === 'price') return o.field === 'volume' ? 'the volume' : `the ${o.field}`;
  if (!isIndicatorId(o.id)) return o.id;
  const def = INDICATOR_MAP[o.id];
  const p = o.params.length ? `(${o.params.join(', ')})` : '';
  const out = def.outputs.length > 1 ? ` ${o.output}` : '';
  return `${def.id === 'BB' ? 'BB' : def.id === 'KC' ? 'KC' : def.id === 'DC' ? 'DC' : def.label}${p}${out}`;
}

/** A value in a sentence that opens a small editor. */
function OperandToken({
  value,
  onChange,
  label,
  onRemove,
  capital = false,
}: {
  value: Operand;
  onChange: (o: Operand) => void;
  label: string;
  onRemove?: () => void;
  capital?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const kindId = useId();
  const kind = value.type === 'indicator' ? `ind:${value.id}` : value.type;
  const text = operandText(value);
  const shown = capital ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`token ${value.type === 'number' ? 'token-n' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${text}. Change`}
        onClick={() => setOpen((o) => !o)}
      >
        {shown}
      </button>
      <Popover anchor={btn} open={open} onClose={close} label={label}>
        <div
          className="space-y-4 px-4 py-2"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
              // Without this, the browser delivers the same Enter to the token once focus is back
              // on it, which clicks it and opens the panel again.
              e.preventDefault();
              close();
              btn.current?.focus();
            }
          }}
        >
          <Field label="Compare with" htmlFor={kindId}>
            <select
              id={kindId}
              className="field"
              value={kind}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'price') onChange({ type: 'price', field: 'close' });
                else if (v === 'number') onChange({ type: 'number', value: 0 });
                else {
                  const id = v.slice(4);
                  if (!isIndicatorId(id)) return;
                  const def = INDICATOR_MAP[id];
                  onChange({ type: 'indicator', id: def.id, params: def.params.map((p) => p.default), output: def.outputs[0] });
                }
              }}
            >
              <option value="price">A price</option>
              <option value="number">A fixed number</option>
              <optgroup label="Drawn on the price">
                {INDICATORS.filter((d) => d.pane === 'overlay').map((d) => (
                  <option key={d.id} value={`ind:${d.id}`}>
                    {d.label}, {lowerFirst(d.description)}
                  </option>
                ))}
              </optgroup>
              <optgroup label="In their own pane">
                {INDICATORS.filter((d) => d.pane === 'separate').map((d) => (
                  <option key={d.id} value={`ind:${d.id}`}>
                    {d.label}, {lowerFirst(d.description)}
                  </option>
                ))}
              </optgroup>
            </select>
          </Field>
          {value.type === 'price' && (
            <PriceField value={value} onChange={onChange} />
          )}
          {value.type === 'number' && (
            <NumberField label="Value" value={value.value} min={LIMITS.number[0]} max={LIMITS.number[1]} onChange={(v) => onChange({ ...value, value: v })} autoFocus />
          )}
          {value.type === 'indicator' && isIndicatorId(value.id) && (
            <IndicatorFields value={value} onChange={onChange} />
          )}
          {onRemove && (
            <div className="border-t border-rule pt-3">
              <Button
                onClick={() => {
                  close();
                  onRemove();
                }}
                className="text-sm"
              >
                Remove this condition
              </Button>
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}

function PriceField({ value, onChange }: { value: Extract<Operand, { type: 'price' }>; onChange: (o: Operand) => void }) {
  const id = useId();
  return (
    <Field label="Which price" htmlFor={id}>
      <select id={id} className="field" data-autofocus value={value.field} onChange={(e) => onChange({ ...value, field: e.target.value as typeof value.field })}>
        {['open', 'high', 'low', 'close', 'volume'].map((f) => (
          <option key={f} value={f}>
            {f === 'volume' ? 'Volume' : `The ${f}`}
          </option>
        ))}
      </select>
    </Field>
  );
}

function NumberField({ label, value, min, max, integer, onChange, autoFocus }: { label: string; value: number; min: number; max: number; integer?: boolean; onChange: (v: number) => void; autoFocus?: boolean }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <NumberInput id={id} block className="field font-mono" value={value} min={min} max={max} integer={integer} describe={`a ${label.toLowerCase()}`} onChange={onChange} {...(autoFocus ? { 'data-autofocus': true } : {})} />
    </Field>
  );
}

function IndicatorFields({ value, onChange }: { value: Extract<Operand, { type: 'indicator' }>; onChange: (o: Operand) => void }) {
  const def = INDICATOR_MAP[value.id as keyof typeof INDICATOR_MAP];
  const outId = useId();
  return (
    <>
      {def.params.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {def.params.map((p, i) => (
            <NumberField
              key={p.key}
              label={p.label}
              value={value.params[i]}
              min={p.min}
              max={p.max}
              integer={p.step >= 1}
              autoFocus={i === 0}
              onChange={(v) => {
                const params = [...value.params];
                params[i] = v;
                onChange({ ...value, params });
              }}
            />
          ))}
        </div>
      )}
      {def.outputs.length > 1 && (
        <Field label="Line" htmlFor={outId}>
          <select id={outId} className="field" value={value.output} onChange={(e) => onChange({ ...value, output: e.target.value })}>
            {def.outputs.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

/** One clause: "Buy when RSI(2) is below 10 and the close is above SMA(200)." */
function Clause({
  verb,
  group,
  onChange,
  tail,
  title,
  empty,
}: {
  verb: string;
  group: RuleGroup;
  onChange: (g: RuleGroup) => void;
  /** Words that follow the conditions, such as the time limit on the sell clause. */
  tail?: ReactNode;
  title: string;
  empty: string;
}) {
  const [announce, setAnnounce] = useState('');
  const [focusAfter, setFocusAfter] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusAfter === null) return;
    const items = listRef.current?.querySelectorAll<HTMLElement>('[data-cond] .token');
    (items?.length ? items[Math.min(focusAfter * 3, items.length - 1)] : addRef.current)?.focus();
    setFocusAfter(null);
  }, [focusAfter]);

  const setRule = (i: number, c: Condition) => onChange({ ...group, rules: group.rules.map((r, j) => (j === i ? c : r)) });
  const remove = (i: number) => {
    onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) });
    setAnnounce(`${title} condition ${i + 1} removed.${group.rules.length - 1 === 0 ? ` No ${title.toLowerCase()} conditions are left.` : ''}`);
    setFocusAfter(Math.max(0, i - 1));
  };
  const lastIndex = group.rules.length - 1;

  return (
    <div className="grid grid-cols-[44px_minmax(0,1fr)]" role="group" aria-label={`${title} rule`}>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <b className="font-semibold leading-7 text-ink">{verb}</b>
      <div ref={listRef} className="min-w-0 leading-7 text-ink-2">
        {group.rules.length === 0 ? (
          <span>{empty}</span>
        ) : (
          group.rules.map((c, i) => (
            <span key={i} data-cond>
              {i === 0 ? 'when ' : i === 1 ? (
                <>
                  {' '}
                  <select className="token token-quiet" aria-label={`${title}: how the conditions combine`} value={group.logic} onChange={(e) => onChange({ ...group, logic: e.target.value as RuleGroup['logic'] })}>
                    <option value="all">and</option>
                    <option value="any">or</option>
                  </select>{' '}
                </>
              ) : (
                ` ${group.logic === 'all' ? 'and' : 'or'} `
              )}
              <OperandToken label={`${title} condition ${i + 1}, left side`} value={c.left} onChange={(left) => setRule(i, { ...c, left })} onRemove={() => remove(i)} />{' '}
              <select className="token token-quiet" aria-label={`${title} condition ${i + 1}, comparison`} value={c.op} onChange={(e) => setRule(i, { ...c, op: e.target.value as Comparator })}>
                {(Object.keys(COMPARE) as Comparator[]).map((k) => (
                  <option key={k} value={k}>
                    {COMPARE[k]}
                  </option>
                ))}
              </select>{' '}
              <OperandToken label={`${title} condition ${i + 1}, right side`} value={c.right} onChange={(right) => setRule(i, { ...c, right })} onRemove={() => remove(i)} />
              {i === lastIndex && !tail ? '.' : ''}
              {i < lastIndex && <br />}
            </span>
          ))
        )}
        {tail}
        <div>
          <button
            ref={addRef}
            type="button"
            disabled={group.rules.length >= LIMITS.rulesPerGroup}
            title={group.rules.length >= LIMITS.rulesPerGroup ? `A clause can hold up to ${LIMITS.rulesPerGroup} conditions` : undefined}
            onClick={() =>
              onChange({ ...group, rules: [...group.rules, { left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'indicator', id: 'SMA', params: [50], output: 'value' } }] })
            }
            className="min-h-6 text-sm leading-5 text-ink-3 transition-colors duration-150 hover:text-ink disabled:opacity-50"
          >
            Add a condition<span className="sr-only"> to the {title.toLowerCase()} rule</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** A numeric token inside a sentence, edited in place. */
export function NumberToken({ value, onChange, min, max, integer, label, suffix }: { value: number; onChange: (v: number) => void; min: number; max: number; integer?: boolean; label: string; suffix?: string }) {
  return (
    <span className="whitespace-nowrap">
      <NumberInput className="token token-n" size={Math.max(1, String(value).length)} value={value} min={min} max={max} integer={integer} describe={label.toLowerCase()} aria-label={label} onChange={onChange} />
      {suffix}
    </span>
  );
}

function RiskRow({ label, value, unit, range, onChange, hint }: { label: string; value: number | null; unit: string; range: readonly [number, number]; onChange: (v: number | null) => void; hint: string }) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-center gap-3">
      <label htmlFor={id} className="flex flex-1 cursor-pointer items-center gap-3 text-ink-2">
        <input id={id} type="checkbox" checked={value != null} onChange={(e) => onChange(e.target.checked ? (unit === 'bars' ? 20 : 10) : null)} />
        {label}
      </label>
      <Hint text={hint} label={`About ${label.toLowerCase()}`} />
      {value == null ? (
        <span className="w-16 text-right font-mono text-sm text-ink-3">off</span>
      ) : (
        <NumberInput
          className="field field-sm w-16 text-right font-mono"
          value={value}
          min={range[0]}
          max={range[1]}
          integer={unit === 'bars'}
          describe={unit === 'bars' ? 'a number of bars' : 'a percentage'}
          aria-label={`${label} in ${unit === '%' ? 'percent' : 'bars'}`}
          onChange={onChange}
        />
      )}
      <span className="w-9 text-sm text-ink-3">{unit}</span>
    </div>
  );
}

function templateKey(s: Strategy) {
  const strip = (x: Strategy) => JSON.stringify({ ...x, name: '' });
  return TEMPLATES.find((t) => strip(t.strategy) === strip(s))?.key ?? '';
}

/**
 * The protocol column: the strategy stated as sentences, every value a token, then three
 * hairline rows for the template, the folded costs and stops, and the placebo settings.
 */
export function Protocol({
  strategy,
  onChange,
  onMessage,
  trade,
  interval,
  foot,
  status,
}: {
  strategy: Strategy;
  onChange: (s: Strategy) => void;
  onMessage: (m: BuilderMessage) => void;
  /** The first sentence: market, side, bar size, years and size. */
  trade: ReactNode;
  interval?: string;
  foot: ReactNode;
  /** Load errors and other notes about the market, shown under the first sentence. */
  status?: ReactNode;
}) {
  const set = (patch: Partial<Strategy>) => onChange({ ...strategy, ...patch });
  const risk = (patch: Partial<Strategy['risk']>) => set({ risk: { ...strategy.risk, ...patch } });
  const u = unitOf(interval);
  const ids = { template: useId(), size: useId(), fee: useId(), slip: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const long = strategy.side === 'long';
  const r = strategy.risk;
  const items = [
    r.maxBars != null && {
      k: 't',
      words: (
        <>
          after <NumberToken label={`Time limit in ${u.many}`} value={r.maxBars} min={LIMITS.maxBars[0]} max={LIMITS.maxBars[1]} integer onChange={(v) => risk({ maxBars: v })} />{' '}
          {r.maxBars === 1 ? u.one : u.many}
        </>
      ),
    },
    r.stopLossPct != null && {
      k: 's',
      words: (
        <>
          at a loss of <NumberToken label="Stop loss in percent" value={r.stopLossPct} min={LIMITS.stopPct[0]} max={LIMITS.stopPct[1]} onChange={(v) => risk({ stopLossPct: v })} suffix="%" />
        </>
      ),
    },
    r.takeProfitPct != null && {
      k: 'p',
      words: (
        <>
          at a gain of <NumberToken label="Take profit in percent" value={r.takeProfitPct} min={LIMITS.takeProfitPct[0]} max={LIMITS.takeProfitPct[1]} onChange={(v) => risk({ takeProfitPct: v })} suffix="%" />
        </>
      ),
    },
    r.trailingStopPct != null && {
      k: 'r',
      words: (
        <>
          <NumberToken label="Trailing stop in percent" value={r.trailingStopPct} min={LIMITS.stopPct[0]} max={LIMITS.stopPct[1]} onChange={(v) => risk({ trailingStopPct: v })} suffix="%" /> below its best price
        </>
      ),
    },
  ].filter(Boolean) as { k: string; words: ReactNode }[];
  const hasExit = strategy.exit.rules.length > 0;
  const tail = items.length ? (
    <>
      {hasExit ? ',' : ''}
      {items.map((it, i) => (
        <span key={it.k}>
          {hasExit || i > 0 ? <br /> : null}
          {hasExit || i > 0 ? 'or ' : ''}
          {it.words}
          {i < items.length - 1 ? ',' : '.'}
        </span>
      ))}
    </>
  ) : null;

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(strategy, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${strategy.name.replace(/\W+/g, '-').toLowerCase() || 'strategy'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const tk = templateKey(strategy);

  return (
    <div className="flex h-full flex-col">
      <h2 className="text-sm text-ink-3">The rule</h2>
      <div className="mt-4 flex flex-col gap-4 text-ink-2">
        <div className="leading-7">{trade}</div>
        {status}
        <Clause
          verb={long ? 'Buy' : 'Short'}
          title="Entry"
          group={strategy.entry}
          onChange={(entry) => set({ entry })}
          empty="has no conditions yet, so nothing will trade."
        />
        <Clause
          verb={long ? 'Sell' : 'Cover'}
          title="Exit"
          group={strategy.exit}
          onChange={(exit) => set({ exit })}
          empty={items.length ? '' : 'has no conditions, so trades close only at the end of the data.'}
          tail={tail}
        />
      </div>

      <div className="mt-8 border-t border-rule">
        <div className="flex min-h-12 items-center justify-between gap-4 border-b border-rule">
          <label htmlFor={ids.template} className="text-ink-2">
            Template
          </label>
          <span className="flex min-w-0 items-center gap-1">
            <select
              id={ids.template}
              className="min-w-0 max-w-[13rem] cursor-pointer appearance-none truncate bg-transparent text-right text-ink [field-sizing:content]"
              value={tk}
              onChange={(e) => {
                const t = TEMPLATES.find((x) => x.key === e.target.value);
                if (t) onChange(structuredClone(t.strategy));
              }}
              aria-describedby={`${ids.template}-d`}
            >
              {!tk && <option value="">Your own rules</option>}
              {TEMPLATES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.strategy.name}
                </option>
              ))}
            </select>
            <span aria-hidden="true" className="relative -top-[3px] ml-2.5 inline-block h-[7px] w-[7px] rotate-45 border-b-[1.5px] border-r-[1.5px] border-ink-3" />
          </span>
          <span id={`${ids.template}-d`} className="sr-only">
            Choosing a template replaces the current rules.
          </span>
        </div>
        <Disclosure label="Costs, stops and size" value={`${strategy.costs.commissionBps} + ${strategy.costs.slippageBps} bps`}>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Size %" htmlFor={ids.size} hint="Percent of the account put into each trade.">
              <NumberInput block id={ids.size} className="field font-mono" value={strategy.sizePct} min={LIMITS.sizePct[0]} max={LIMITS.sizePct[1]} describe="a size" onChange={(v) => set({ sizePct: v })} />
            </Field>
            <Field label="Fee bps" htmlFor={ids.fee} hint="Commission per side in basis points. One basis point is 0.01%.">
              <NumberInput block id={ids.fee} className="field font-mono" value={strategy.costs.commissionBps} min={LIMITS.costBps[0]} max={LIMITS.costBps[1]} describe="a fee" onChange={(v) => set({ costs: { ...strategy.costs, commissionBps: v } })} />
            </Field>
            <Field label="Slip bps" htmlFor={ids.slip} hint="Slippage per side in basis points, always against you.">
              <NumberInput block id={ids.slip} className="field font-mono" value={strategy.costs.slippageBps} min={LIMITS.costBps[0]} max={LIMITS.costBps[1]} describe="a slippage" onChange={(v) => set({ costs: { ...strategy.costs, slippageBps: v } })} />
            </Field>
          </div>
          <div className="mt-4">
            <RiskRow label="Stop loss" unit="%" range={LIMITS.stopPct} value={r.stopLossPct} hint="Leave if the price moves this far against the entry. Checked against each bar's high and low; a gap through the stop fills at the open." onChange={(v) => risk({ stopLossPct: v })} />
            <RiskRow label="Take profit" unit="%" range={LIMITS.takeProfitPct} value={r.takeProfitPct} hint="Leave when the price moves this far in your favour." onChange={(v) => risk({ takeProfitPct: v })} />
            <RiskRow label="Trailing stop" unit="%" range={LIMITS.stopPct} value={r.trailingStopPct} hint="A stop that follows the best price reached since the entry." onChange={(v) => risk({ trailingStopPct: v })} />
            <RiskRow label="Time limit" unit="bars" range={LIMITS.maxBars} value={r.maxBars} hint="Leave at the next open once the trade has been held this many bars." onChange={(v) => risk({ maxBars: v })} />
          </div>
        </Disclosure>
        <div className="flex min-h-12 items-center justify-between gap-4 border-b border-rule text-ink-2">
          <span className="flex items-center gap-1">
            Placebo runs
            <Hint
              label="About placebo runs"
              text={`Each backtest is compared with ${PLACEBO_RUNS} runs that make the same trades, with the same holding periods, side, size and costs, at random dates in the same years. The seed is fixed, so the same rules always give the same answer.`}
            />
          </span>
          <span className="font-mono text-sm text-ink">{PLACEBO_RUNS} · seed 42</span>
        </div>
      </div>

      <div className="mt-auto flex flex-col gap-2 pt-8">
        {foot}
        <p className="flex flex-wrap gap-x-4 text-sm">
          <button type="button" onClick={exportJson} className="min-h-6 text-ink-3 hover:text-ink">
            Save the rule as JSON
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} className="min-h-6 text-ink-3 hover:text-ink">
            Open a saved rule
          </button>
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            let parsed: unknown;
            try {
              if (f.size > 1_000_000) throw new Error('too large');
              parsed = JSON.parse(await f.text());
            } catch {
              onMessage({ tone: 'bad', title: `Could not open ${f.name}`, text: 'It is not a readable JSON file. Rules saved from Placebo are small JSON documents.' });
              return;
            }
            const check = checkStrategy(parsed);
            if (!check.ok) {
              onMessage({ tone: 'bad', title: `Could not open ${f.name}`, text: `It is not a rule this version can use, because ${check.reason}. Your current rules are unchanged.` });
              return;
            }
            onChange(check.strategy);
            onMessage(
              check.adjusted.length
                ? { tone: 'warn', title: `Opened ${f.name}, with changes`, text: `Some settings were out of range and moved to the nearest allowed value: ${check.adjusted.join('; ')}.` }
                : { tone: 'good', title: `Opened ${f.name}`, text: `The rules of ${check.strategy.name || 'the strategy'} are loaded and every figure now uses them.` },
            );
          }}
        />
      </div>
    </div>
  );
}
