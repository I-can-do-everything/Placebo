import { useRef } from 'react';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { INDICATORS, INDICATOR_MAP } from '../core/indicators';
import { COMPARATOR_LABEL, TEMPLATES, type Comparator, type Condition, type Operand, type RuleGroup, type Strategy } from '../core/strategy';
import { isStrategy } from '../lib/share';
import { Button, Field, Hint, inputCls } from './ui';

const smallSel = 'rounded-md border border-line bg-bg px-1.5 py-1 text-xs text-ink outline-none focus:border-s1';
const smallNum = 'w-14 rounded-md border border-line bg-bg px-1.5 py-1 text-right font-mono text-xs text-ink outline-none focus:border-s1';

function OperandEditor({ value, onChange }: { value: Operand; onChange: (o: Operand) => void }) {
  const kind = value.type === 'indicator' ? `ind:${value.id}` : value.type;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <select
        className={smallSel}
        value={kind}
        aria-label="Operand type"
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'price') onChange({ type: 'price', field: 'close' });
          else if (v === 'number') onChange({ type: 'number', value: 0 });
          else {
            const def = INDICATOR_MAP[v.slice(4)];
            onChange({ type: 'indicator', id: def.id, params: def.params.map((p) => p.default), output: def.outputs[0] });
          }
        }}
      >
        <option value="price">Price</option>
        <option value="number">Number</option>
        <optgroup label="Overlays">
          {INDICATORS.filter((d) => d.pane === 'overlay').map((d) => (
            <option key={d.id} value={`ind:${d.id}`}>
              {d.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Oscillators">
          {INDICATORS.filter((d) => d.pane === 'separate').map((d) => (
            <option key={d.id} value={`ind:${d.id}`}>
              {d.label}
            </option>
          ))}
        </optgroup>
      </select>
      {value.type === 'price' && (
        <select className={smallSel} value={value.field} aria-label="Price field" onChange={(e) => onChange({ ...value, field: e.target.value as typeof value.field })}>
          {['open', 'high', 'low', 'close', 'volume'].map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      )}
      {value.type === 'number' && (
        <input type="number" className={smallNum} value={value.value} step="any" aria-label="Number" onChange={(e) => onChange({ ...value, value: +e.target.value })} />
      )}
      {value.type === 'indicator' &&
        (() => {
          const def = INDICATOR_MAP[value.id];
          return (
            <>
              {def.params.map((p, i) => (
                <input
                  key={p.key}
                  type="number"
                  title={p.label}
                  aria-label={`${def.label} ${p.label}`}
                  className={smallNum}
                  value={value.params[i]}
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  onChange={(e) => {
                    const params = [...value.params];
                    params[i] = +e.target.value;
                    onChange({ ...value, params });
                  }}
                />
              ))}
              {def.outputs.length > 1 && (
                <select className={smallSel} value={value.output} aria-label="Indicator output" onChange={(e) => onChange({ ...value, output: e.target.value })}>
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

function GroupEditor({ title, group, onChange, accent }: { title: string; group: RuleGroup; onChange: (g: RuleGroup) => void; accent: string }) {
  const setRule = (i: number, c: Condition) => onChange({ ...group, rules: group.rules.map((r, j) => (j === i ? c : r)) });
  return (
    <div className="rounded-lg border border-line bg-bg/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full" style={{ background: accent }} />
        <h4 className="text-xs font-semibold uppercase tracking-wide">{title}</h4>
        <span className="text-[11px] text-ink-3">when</span>
        <select className={smallSel} value={group.logic} onChange={(e) => onChange({ ...group, logic: e.target.value as RuleGroup['logic'] })} aria-label={`${title} logic`}>
          <option value="all">ALL conditions</option>
          <option value="any">ANY condition</option>
        </select>
        <span className="text-[11px] text-ink-3">are true</span>
      </div>
      <div className="space-y-2">
        {group.rules.map((c, i) => (
          <div key={i} className="rounded-md border border-line/70 bg-panel p-2">
            <div className="flex items-start gap-1">
              <div className="flex-1 space-y-1.5">
                <OperandEditor value={c.left} onChange={(left) => setRule(i, { ...c, left })} />
                <select className={`${smallSel} font-medium text-s1`} value={c.op} aria-label="Comparator" onChange={(e) => setRule(i, { ...c, op: e.target.value as Comparator })}>
                  {(Object.keys(COMPARATOR_LABEL) as Comparator[]).map((k) => (
                    <option key={k} value={k}>
                      {COMPARATOR_LABEL[k]}
                    </option>
                  ))}
                </select>
                <OperandEditor value={c.right} onChange={(right) => setRule(i, { ...c, right })} />
              </div>
              <button className="p-1 text-ink-3 hover:text-[#eb6263]" aria-label="Remove condition" onClick={() => onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) })}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {!group.rules.length && <p className="text-[11px] text-ink-3">No conditions{title === 'Exit' ? '. Positions close only via stops, targets or time.' : '.'}</p>}
        <button
          className="flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-line py-1.5 text-xs text-ink-2 hover:border-ink-3 hover:text-ink"
          onClick={() =>
            onChange({
              ...group,
              rules: [...group.rules, { left: { type: 'price', field: 'close' }, op: 'gt', right: { type: 'indicator', id: 'SMA', params: [50], output: 'value' } }],
            })
          }
        >
          <Plus size={12} /> Add condition
        </button>
      </div>
    </div>
  );
}

function RiskInput({ label, value, onChange, unit, hint }: { label: string; value: number | null; onChange: (v: number | null) => void; unit: string; hint: string }) {
  return (
    <div className="flex items-center gap-2">
      <input type="checkbox" checked={value != null} aria-label={`Enable ${label}`} onChange={(e) => onChange(e.target.checked ? (unit === 'bars' ? 20 : 10) : null)} />
      <span className="flex flex-1 items-center gap-1 text-xs text-ink-2">
        {label} <Hint text={hint} />
      </span>
      <input
        type="number"
        className={`${smallNum} w-16 disabled:opacity-30`}
        disabled={value == null}
        value={value ?? ''}
        min={unit === 'bars' ? 1 : 0.1}
        step={unit === 'bars' ? 1 : 0.5}
        aria-label={label}
        onChange={(e) => onChange(Math.max(unit === 'bars' ? 1 : 0.1, +e.target.value))}
      />
      <span className="w-7 text-[11px] text-ink-3">{unit}</span>
    </div>
  );
}

export function StrategyBuilder({ strategy, onChange }: { strategy: Strategy; onChange: (s: Strategy) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Strategy>) => onChange({ ...strategy, ...patch });

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(strategy, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${strategy.name.replace(/\W+/g, '-').toLowerCase() || 'strategy'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-3 rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Strategy</h2>
        <select
          className="rounded-lg border border-line bg-bg px-2 py-1 text-xs text-ink-2"
          value=""
          aria-label="Load a template"
          onChange={(e) => {
            const t = TEMPLATES.find((x) => x.key === e.target.value);
            if (t) onChange(structuredClone(t.strategy));
          }}
        >
          <option value="">Templates…</option>
          {TEMPLATES.map((t) => (
            <option key={t.key} value={t.key} title={t.description}>
              {t.strategy.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <input className={inputCls} value={strategy.name} aria-label="Strategy name" onChange={(e) => set({ name: e.target.value })} />
        <div className="flex overflow-hidden rounded-lg border border-line text-xs">
          {(['long', 'short'] as const).map((s) => (
            <button key={s} onClick={() => set({ side: s })} className={`px-3 capitalize ${strategy.side === s ? 'bg-s1 text-white' : 'text-ink-2 hover:text-ink'}`}>
              {s}
            </button>
          ))}
        </div>
      </div>

      <GroupEditor title="Entry" group={strategy.entry} accent="#338ced" onChange={(entry) => set({ entry })} />
      <GroupEditor title="Exit" group={strategy.exit} accent="#e76624" onChange={(exit) => set({ exit })} />

      <div className="space-y-2 rounded-lg border border-line bg-bg/50 p-3">
        <h4 className="text-xs font-semibold uppercase tracking-wide">Risk management</h4>
        <RiskInput label="Stop loss" unit="%" value={strategy.risk.stopLossPct} hint="Exit if price moves this far against the entry. Checked intrabar; gaps fill at the open." onChange={(v) => set({ risk: { ...strategy.risk, stopLossPct: v } })} />
        <RiskInput label="Take profit" unit="%" value={strategy.risk.takeProfitPct} hint="Exit when price moves this far in your favor." onChange={(v) => set({ risk: { ...strategy.risk, takeProfitPct: v } })} />
        <RiskInput label="Trailing stop" unit="%" value={strategy.risk.trailingStopPct} hint="Stop that follows the best price since entry." onChange={(v) => set({ risk: { ...strategy.risk, trailingStopPct: v } })} />
        <RiskInput label="Max holding" unit="bars" value={strategy.risk.maxBars} hint="Exit at the next open after this many bars in the trade." onChange={(v) => set({ risk: { ...strategy.risk, maxBars: v } })} />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Field label="Size %" hint="Percent of equity committed per trade.">
          <input type="number" className={inputCls} value={strategy.sizePct} min={1} max={100} onChange={(e) => set({ sizePct: Math.min(100, Math.max(1, +e.target.value)) })} />
        </Field>
        <Field label="Fee bps" hint="Commission per side in basis points (1 bp = 0.01%).">
          <input type="number" className={inputCls} value={strategy.costs.commissionBps} min={0} step={0.5} onChange={(e) => set({ costs: { ...strategy.costs, commissionBps: Math.max(0, +e.target.value) } })} />
        </Field>
        <Field label="Slip bps" hint="Slippage per side in basis points, applied against you on every fill.">
          <input type="number" className={inputCls} value={strategy.costs.slippageBps} min={0} step={0.5} onChange={(e) => set({ costs: { ...strategy.costs, slippageBps: Math.max(0, +e.target.value) } })} />
        </Field>
      </div>

      <div className="flex gap-2">
        <Button onClick={exportJson} className="flex-1">
          <Download size={14} /> Export JSON
        </Button>
        <Button onClick={() => fileRef.current?.click()} className="flex-1">
          <Upload size={14} /> Import
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const parsed = JSON.parse(await f.text());
              if (!isStrategy(parsed)) throw new Error('Not a Placebo strategy file');
              onChange(parsed);
            } catch (err) {
              alert((err as Error).message);
            }
          }}
        />
      </div>
    </div>
  );
}
