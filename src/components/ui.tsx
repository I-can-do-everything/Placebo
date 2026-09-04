import { useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

export const SERIES = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

export function Card({ title, subtitle, right, children, className = '' }: { title?: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel p-4 ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex items-start justify-between gap-3">
          <div>
            {title && <h3 className="text-sm font-semibold text-ink">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-2">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, tone, hint }: { label: string; value: string; sub?: ReactNode; tone?: 'good' | 'bad'; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3">
      <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-2">
        {label}
        {hint && <Hint text={hint} />}
      </div>
      <div className="mt-1 font-mono text-2xl font-semibold text-ink">{value}</div>
      {sub && (
        <div className={`mt-0.5 text-xs ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-[#eb6263]' : 'text-ink-2'}`}>{sub}</div>
      )}
    </div>
  );
}

export function Hint({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <Info size={12} className="cursor-help text-ink-3" aria-label={text} />
      {open && (
        <span className="absolute left-1/2 top-5 z-50 w-60 -translate-x-1/2 rounded-lg border border-line bg-panel-2 p-2 text-[11px] normal-case tracking-normal text-ink shadow-xl">
          {text}
        </span>
      )}
    </span>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { key: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel p-1" role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          role="tab"
          aria-selected={value === it.key}
          onClick={() => onChange(it.key)}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition ${
            value === it.key ? 'bg-panel-2 text-ink shadow-inner' : 'text-ink-2 hover:text-ink'
          }`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-2">
        {label}
        {hint && <Hint text={hint} />}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  'w-full rounded-lg border border-line bg-bg px-2.5 py-1.5 text-sm text-ink outline-none focus:border-s1 focus:ring-1 focus:ring-s1/40';

export function Button({ children, onClick, variant = 'ghost', className = '', title, disabled }: { children: ReactNode; onClick?: () => void; variant?: 'primary' | 'ghost'; className?: string; title?: string; disabled?: boolean }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:opacity-40 ${
        variant === 'primary' ? 'bg-s1 text-white hover:bg-[#2a7ad6]' : 'border border-line text-ink-2 hover:border-ink-3 hover:text-ink'
      } ${className}`}
    >
      {children}
    </button>
  );
}

/** Shared tooltip shell for Recharts `content`. */
export function TooltipBox({ title, rows }: { title: ReactNode; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="rounded-lg border border-line bg-panel-2/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-2">
            {r.color && <span className="inline-block h-2 w-2 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-mono text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4" style={{ background: it.dashed ? `repeating-linear-gradient(90deg, ${it.color} 0 4px, transparent 4px 7px)` : it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}
