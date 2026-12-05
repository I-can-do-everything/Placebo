import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Download, Plus, Upload, X } from 'lucide-react';
import { INDICATORS, INDICATOR_MAP, isIndicatorId } from '../core/indicators';
import { COMPARATOR_LABEL, TEMPLATES, type Comparator, type Condition, type Operand, type RuleGroup, type Strategy } from '../core/strategy';
import { checkStrategy, LIMITS } from '../lib/validate';
import { Button, Field, Hint, NumberInput, inputCls, selectCls, smallNum, smallSel } from './ui';

export type BuilderMessage = { tone: 'good' | 'warn' | 'bad'; title: string; text: string };

function OperandEditor({ value, onChange, label }: { value: Operand; onChange: (o: Operand) => void; label: string }) {
  const kind = value.type === 'indicator' ? `ind:${value.id}` : value.type;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <select
        className={`${smallSel} max-w-full`}
        value={kind}
        aria-label={label}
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
        <option value="price">Price</option>
        <option value="number">A number</option>
        <optgroup label="Overlays (drawn on price)">
          {INDICATORS.filter((d) => d.pane === 'overlay').map((d) => (
            <option key={d.id} value={`ind:${d.id}`}>
              {d.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Oscillators (own pane)">
          {INDICATORS.filter((d) => d.pane === 'separate').map((d) => (
            <option key={d.id} value={`ind:${d.id}`}>
              {d.label}
            </option>
          ))}
        </optgroup>
      </select>
      {value.type === 'price' && (
        <select className={smallSel} value={value.field} aria-label={`${label}: price field`} onChange={(e) => onChange({ ...value, field: e.target.value as typeof value.field })}>
          {['open', 'high', 'low', 'close', 'volume'].map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      )}
      {value.type === 'number' && (
        <NumberInput
          className={smallNum}
          value={value.value}
          min={LIMITS.number[0]}
          max={LIMITS.number[1]}
          describe="a number"
          aria-label={`${label}: value`}
          onChange={(v) => onChange({ ...value, value: v })}
        />
      )}
      {value.type === 'indicator' &&
        (() => {
          if (!isIndicatorId(value.id)) return <span className="text-sm text-bad">Unknown indicator</span>;
          const def = INDICATOR_MAP[value.id];
          return (
            <>
              {def.params.map((p, i) => (
                <NumberInput
                  key={p.key}
                  title={p.label}
                  aria-label={`${label}: ${def.label} ${p.label}`}
                  className={smallNum}
                  value={value.params[i]}
                  min={p.min}
                  max={p.max}
                  integer={p.step >= 1}
                  describe={`a ${p.label.toLowerCase()}`}
                  onChange={(v) => {
                    const params = [...value.params];
                    params[i] = v;
                    onChange({ ...value, params });
                  }}
                />
              ))}
              {def.outputs.length > 1 && (
                <select className={smallSel} value={value.output} aria-label={`${label}: ${def.label} output`} onChange={(e) => onChange({ ...value, output: e.target.value })}>
                  {def.outputs.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              )}
            </>
          );
        })()}
    </div>
  );
}

function GroupEditor({ title, verb, group, onChange, emptyText }: { title: string; verb: string; group: RuleGroup; onChange: (g: RuleGroup) => void; emptyText: string }) {
  const setRule = (i: number, c: Condition) => onChange({ ...group, rules: group.rules.map((r, j) => (j === i ? c : r)) });
  const logicId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // After a removal, focus moves to the condition that took its place (or the one before it,
  // or the Add button when none are left) instead of falling back to the top of the page.
  const [focusAfter, setFocusAfter] = useState<number | null>(null);
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    if (focusAfter === null) return;
    const items = listRef.current?.querySelectorAll<HTMLElement>(':scope > li');
    const target = items?.length ? items[Math.min(focusAfter, items.length - 1)].querySelector<HTMLElement>('select, input, button') : addRef.current;
    (target ?? addRef.current)?.focus();
    setFocusAfter(null);
  }, [focusAfter]);

  const remove = (i: number) => {
    onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) });
    setAnnounce(`${title} condition ${i + 1} removed. ${group.rules.length - 1 === 0 ? `No ${title.toLowerCase()} conditions are left.` : ''}`);
    setFocusAfter(i);
  };

  return (
    <fieldset className="min-w-0 border-t border-line pt-3">
      <legend className="sr-only">{title} rules</legend>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <h3 className="font-semibold text-ink">{title}</h3>
        <label htmlFor={logicId} className="text-ink-2">
          {verb} when
        </label>
        <select id={logicId} className={smallSel} value={group.logic} onChange={(e) => onChange({ ...group, logic: e.target.value as RuleGroup['logic'] })}>
          <option value="all">all</option>
          <option value="any">any</option>
        </select>
        <span className="text-ink-2">of these are true</span>
      </div>
      <ol ref={listRef} className="space-y-2">
        {group.rules.map((c, i) => (
          <li key={i} className="rounded-md border border-line bg-bg px-2.5 py-2">
            <div className="flex items-start gap-2">
              <span className="mt-1.5 w-5 shrink-0 font-mono text-xs text-ink-3" aria-hidden="true">
                {i + 1}.
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <OperandEditor label={`${title} condition ${i + 1}, left side`} value={c.left} onChange={(left) => setRule(i, { ...c, left })} />
                <select className={`${smallSel} font-medium`} value={c.op} aria-label={`${title} condition ${i + 1}, comparison`} onChange={(e) => setRule(i, { ...c, op: e.target.value as Comparator })}>
                  {(Object.keys(COMPARATOR_LABEL) as Comparator[]).map((k) => (
                    <option key={k} value={k}>
                      {COMPARATOR_LABEL[k]}
                    </option>
                  ))}
                </select>
                <OperandEditor label={`${title} condition ${i + 1}, right side`} value={c.right} onChange={(right) => setRule(i, { ...c, right })} />
              </div>
              <button
                type="button"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:bg-bad-wash hover:text-bad"
                aria-label={`Remove ${title.toLowerCase()} condition ${i + 1}`}
                title="Remove condition"
                onClick={() => remove(i)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </li>
        ))}
      </ol>
      {!group.rules.length && <p className="text-sm text-ink-2">{emptyText}</p>}
      <Button
        ref={addRef}
        size="sm"
        variant="ghost"
        className="mt-1.5 -ml-2"
        disabled={group.rules.length >= LIMITS.rulesPerGroup}
        title={group.rules.length >= LIMITS.rulesPerGroup ? `A group can hold up to ${LIMITS.rulesPerGroup} conditions` : undefined}
        onClick={() =>
          onChange({
            ...group,
            rules: [...group.rules, { left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'indicator', id: 'SMA', params: [50], output: 'value' } }],
          })
        }
      >
        <Plus size={14} aria-hidden="true" /> Add {title.toLowerCase()} condition
      </Button>
    </fieldset>
  );
}

function RiskInput({
  label,
  value,
  onChange,
  unit,
  hint,
  range,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  unit: string;
  hint: string;
  range: readonly [number, number];
}) {
  const id = useId();
  return (
    <div className="flex min-h-9 items-center gap-2">
      <span className="flex flex-1 items-center gap-1 text-sm text-ink">
        <label htmlFor={id} className="-ml-1 flex min-h-8 cursor-pointer items-center gap-2 rounded-sm pl-1 pr-1">
          <input id={id} type="checkbox" checked={value != null} onChange={(e) => onChange(e.target.checked ? (unit === 'bars' ? 20 : 10) : null)} />
          {label}
        </label>
        <Hint text={hint} label={`About ${label.toLowerCase()}`} />
      </span>
      {value == null ? (
        <input type="text" className={smallNum} disabled value="" title={`Tick ${label.toLowerCase()} to set a value`} aria-label={`${label} in ${unit === '%' ? 'percent' : 'bars'}, off`} />
      ) : (
        <NumberInput
          className={smallNum}
          value={value}
          min={range[0]}
          max={range[1]}
          integer={unit === 'bars'}
          describe={unit === 'bars' ? 'a number of bars' : 'a percentage'}
          aria-label={`${label} in ${unit === '%' ? 'percent' : 'bars'}`}
          onChange={onChange}
        />
      )}
      <span className="w-8 text-sm text-ink-2">{unit}</span>
    </div>
  );
}

const SIDES = [
  { value: 'long', label: 'Long (buy)' },
  { value: 'short', label: 'Short (sell)' },
] as const;

/** Long or short, as a radio group with roving focus and arrow keys. */
function Direction({ value, onChange }: { value: Strategy['side']; onChange: (s: Strategy['side']) => void }) {
  const labelId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (SIDES.findIndex((x) => x.value === value) + d + SIDES.length) % SIDES.length;
    onChange(SIDES[i].value);
    refs.current[i]?.focus();
  };
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center gap-1">
        <span id={labelId} className="text-sm font-medium text-ink-2">
          Direction
        </span>
        <Hint label="About direction" text="Long buys and profits when the price rises. Short sells borrowed shares and profits when the price falls." />
      </div>
      <div role="radiogroup" aria-labelledby={labelId} onKeyDown={onKey} className="flex min-h-9 overflow-hidden rounded-md border border-edge text-sm">
        {SIDES.map((s, i) => (
          <button
            key={s.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={value === s.value}
            tabIndex={value === s.value ? 0 : -1}
            onClick={() => onChange(s.value)}
            className={`whitespace-nowrap px-2.5 transition-colors duration-150 ${value === s.value ? 'bg-ink font-medium text-bg' : 'text-ink-2 hover:bg-surface-2 hover:text-ink'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function StrategyBuilder({ strategy, onChange, onMessage }: { strategy: Strategy; onChange: (s: Strategy) => void; onMessage: (m: BuilderMessage) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const ids = { template: useId(), name: useId(), size: useId(), fee: useId(), slip: useId() };
  const set = (patch: Partial<Strategy>) => onChange({ ...strategy, ...patch });

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(strategy, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${strategy.name.replace(/\W+/g, '-').toLowerCase() || 'strategy'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="space-y-4">
      <Field label="Start from a template" htmlFor={ids.template} hint="Loading a template replaces your current rules. Save them as JSON or copy the share link first if you want to keep them.">
        <select
          id={ids.template}
          className={selectCls}
          value=""
          onChange={(e) => {
            const t = TEMPLATES.find((x) => x.key === e.target.value);
            if (t) onChange(structuredClone(t.strategy));
          }}
        >
          <option value="">Choose a template…</option>
          {TEMPLATES.map((t) => (
            <option key={t.key} value={t.key}>
              {t.strategy.name}: {t.description}
            </option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Field label="Name" htmlFor={ids.name}>
          <input id={ids.name} className={inputCls} value={strategy.name} onChange={(e) => set({ name: e.target.value })} autoComplete="off" />
        </Field>
        <Direction value={strategy.side} onChange={(side) => set({ side })} />
      </div>

      <GroupEditor title="Entry" verb="Open a position" group={strategy.entry} onChange={(entry) => set({ entry })} emptyText="No entry conditions, so the strategy will never trade. Add one below." />
      <GroupEditor
        title="Exit"
        verb="Close it"
        group={strategy.exit}
        onChange={(exit) => set({ exit })}
        emptyText="No exit conditions. Positions close only through the stops, target or time limit below."
      />

      <fieldset className="min-w-0 border-t border-line pt-3">
        <legend className="sr-only">Risk management</legend>
        <h3 className="mb-1 text-sm font-semibold text-ink">Risk management</h3>
        <RiskInput label="Stop loss" unit="%" range={LIMITS.stopPct} value={strategy.risk.stopLossPct} hint="Exit if price moves this far against the entry. Checked against each bar's high and low; a gap through the stop fills at the open." onChange={(v) => set({ risk: { ...strategy.risk, stopLossPct: v } })} />
        <RiskInput label="Take profit" unit="%" range={LIMITS.takeProfitPct} value={strategy.risk.takeProfitPct} hint="Exit when price moves this far in your favor." onChange={(v) => set({ risk: { ...strategy.risk, takeProfitPct: v } })} />
        <RiskInput label="Trailing stop" unit="%" range={LIMITS.stopPct} value={strategy.risk.trailingStopPct} hint="A stop that follows the best price reached since entry." onChange={(v) => set({ risk: { ...strategy.risk, trailingStopPct: v } })} />
        <RiskInput label="Max holding" unit="bars" range={LIMITS.maxBars} value={strategy.risk.maxBars} hint="Exit at the next open once the trade has been held this many bars." onChange={(v) => set({ risk: { ...strategy.risk, maxBars: v } })} />
      </fieldset>

      <fieldset className="min-w-0 border-t border-line pt-3">
        <legend className="sr-only">Position size and costs</legend>
        <h3 className="mb-2 text-sm font-semibold text-ink">Size and costs</h3>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Size %" htmlFor={ids.size} hint="Percent of equity committed to each trade.">
            <NumberInput block id={ids.size} className={`${inputCls} font-mono`} value={strategy.sizePct} min={LIMITS.sizePct[0]} max={LIMITS.sizePct[1]} describe="a size" onChange={(v) => set({ sizePct: v })} />
          </Field>
          <Field label="Fee bps" htmlFor={ids.fee} hint="Commission per side in basis points. One basis point is 0.01%.">
            <NumberInput block id={ids.fee} className={`${inputCls} font-mono`} value={strategy.costs.commissionBps} min={LIMITS.costBps[0]} max={LIMITS.costBps[1]} describe="a fee" onChange={(v) => set({ costs: { ...strategy.costs, commissionBps: v } })} />
          </Field>
          <Field label="Slip bps" htmlFor={ids.slip} hint="Slippage per side in basis points, always applied against you.">
            <NumberInput block id={ids.slip} className={`${inputCls} font-mono`} value={strategy.costs.slippageBps} min={LIMITS.costBps[0]} max={LIMITS.costBps[1]} describe="a slippage" onChange={(v) => set({ costs: { ...strategy.costs, slippageBps: v } })} />
          </Field>
        </div>
      </fieldset>

      <div className="flex gap-2 border-t border-line pt-3">
        <Button onClick={exportJson} className="flex-1" size="sm">
          <Download size={14} aria-hidden="true" /> Save as JSON
        </Button>
        <Button onClick={() => fileRef.current?.click()} className="flex-1" size="sm">
          <Upload size={14} aria-hidden="true" /> Open JSON
        </Button>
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
              onMessage({ tone: 'bad', title: `Could not open ${f.name}`, text: 'It is not a readable JSON file. Strategy files saved with Save as JSON are small JSON documents.' });
              return;
            }
            const check = checkStrategy(parsed);
            if (!check.ok) {
              onMessage({ tone: 'bad', title: `Could not open ${f.name}`, text: `It is not a strategy this version can use, because ${check.reason}. Your current rules are unchanged.` });
              return;
            }
            onChange(check.strategy);
            onMessage(
              check.adjusted.length
                ? { tone: 'warn', title: `Opened ${f.name}, with changes`, text: `Some settings were out of range and moved to the nearest allowed value: ${check.adjusted.join('; ')}.` }
                : { tone: 'good', title: `Opened ${f.name}`, text: `The rules of ${check.strategy.name || 'the strategy'} are loaded and the results below now use them.` },
            );
          }}
        />
      </div>
    </div>
  );
}
