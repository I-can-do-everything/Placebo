import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { CircleAlert, CircleCheck, CircleX, Info } from 'lucide-react';

/* Form control classes. Borders use the `edge` token, which clears 3:1 against the page. */
export const inputCls =
  'w-full min-h-9 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-3 transition-colors duration-150 hover:border-ink-3 focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-50';
export const selectCls = `${inputCls} pr-7`;
export const smallSel =
  'min-h-8 rounded-md border border-edge bg-surface px-1.5 py-1 text-sm text-ink transition-colors duration-150 hover:border-ink-3 focus-visible:border-accent';
export const smallNum =
  'min-h-8 w-16 rounded-md border border-edge bg-surface px-1.5 py-1 text-right font-mono text-sm text-ink transition-colors duration-150 hover:border-ink-3 focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-40';

/** A bordered block with an optional ruled header. */
export function Panel({
  title,
  subtitle,
  right,
  children,
  className = '',
  id,
  headingLevel = 3,
  bodyClassName = 'p-4',
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  headingLevel?: 2 | 3 | 4;
  bodyClassName?: string;
}) {
  const H = `h${headingLevel}` as 'h3';
  const hid = useId();
  return (
    <section id={id} aria-labelledby={title ? hid : undefined} className={`min-w-0 rounded-lg border border-line bg-surface ${className}`}>
      {(title || right) && (
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && (
              <H id={hid} className="text-base font-semibold leading-6 text-ink">
                {title}
              </H>
            )}
            {subtitle && <p className="mt-0.5 text-sm text-ink-2">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** Numbered step heading: a boxed step number and the title over a ruled line. */
export function StepHeading({ n, title, children, id }: { n: number; title: string; children?: ReactNode; id?: string }) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-2.5 border-b border-ink pb-1.5">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border border-ink text-sm font-semibold text-ink" aria-hidden="true">
          {n}
        </span>
        <h2 id={id} className="display text-lg text-ink">
          <span className="sr-only">Step {n}: </span>
          {title}
        </h2>
      </div>
      {children && <p className="mt-2 text-sm text-ink-2">{children}</p>}
    </div>
  );
}

export function Kpi({ label, value, sub, tone, hint, words }: { label: string; value: string; sub?: ReactNode; tone?: 'good' | 'bad'; hint?: string; words?: boolean }) {
  return (
    <div className="min-w-0 bg-surface px-4 py-3">
      <div className="flex items-center gap-1 text-sm text-ink-2">
        {label}
        {hint && <Hint text={hint} label={`What ${label.toLowerCase()} means`} />}
      </div>
      {/* Figures are set in the mono face; a value that is a phrase reads better in the text face. */}
      <div className={`mt-0.5 font-medium text-ink ${words ? 'text-lg leading-7' : 'font-mono text-xl'}`}>{value}</div>
      {sub && (
        <div className={`mt-0.5 flex items-baseline gap-1 text-sm ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : 'text-ink-2'}`}>
          {/* The words in `sub` carry the comparison; the arrow and color only repeat it. */}
          {tone && <span aria-hidden="true">{tone === 'good' ? '▲' : '▼'}</span>}
          {sub}
        </div>
      )}
    </div>
  );
}

/**
 * Toggletip. A mouse hover or keyboard focus previews it; a click or tap pins it open, and a
 * second click, a tap elsewhere, Escape or moving focus away closes it. Touch never relies on
 * hover, so a single tap always shows the text. The text is also the button's description.
 */
export function Hint({ text, label = 'More information' }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const id = useId();

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const w = Math.min(272, window.innerWidth - 24);
      setPos({ left: Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)), top: r.bottom + 6 });
    }
  };
  const show = () => {
    place();
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setPinned(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close();
    const onScroll = () => close();
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  return (
    <span
      ref={wrap}
      className="inline-flex"
      onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && !pinned && setOpen(false)}
    >
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onFocus={show}
        onBlur={close}
        onClick={() => {
          // The first click pins the tip (even if hover or focus already showed it); the next one closes it.
          if (pinned) close();
          else {
            show();
            setPinned(true);
          }
        }}
        className="-my-1 inline-flex h-6 w-6 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:text-ink"
      >
        <Info size={14} aria-hidden="true" />
      </button>
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        style={pos ? { left: pos.left, top: pos.top } : undefined}
        className="fixed z-50 w-[min(17rem,calc(100vw-24px))] rounded-md border border-line bg-surface px-3 py-2 text-sm font-normal normal-case leading-5 tracking-normal text-ink shadow-pop"
      >
        {text}
      </span>
    </span>
  );
}

/** WAI-ARIA tabs with arrow-key, Home and End navigation. */
export function Tabs<T extends string>({ value, onChange, items, label, idPrefix }: { value: T; onChange: (v: T) => void; items: { key: T; label: ReactNode }[]; label: string; idPrefix: string }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    const i = items.findIndex((it) => it.key === value);
    const next =
      e.key === 'ArrowRight' ? (i + 1) % items.length : e.key === 'ArrowLeft' ? (i - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next].key);
    refs.current[items[next].key]?.focus();
  };
  return (
    <div className="scroll-thin flex gap-1 overflow-x-auto border-b border-line" role="tablist" aria-label={label} onKeyDown={onKey}>
      {items.map((it) => {
        const sel = value === it.key;
        return (
          <button
            key={it.key}
            ref={(el) => {
              refs.current[it.key] = el;
            }}
            id={`${idPrefix}-tab-${it.key}`}
            role="tab"
            type="button"
            aria-selected={sel}
            aria-controls={`${idPrefix}-panel-${it.key}`}
            tabIndex={sel ? 0 : -1}
            onClick={() => onChange(it.key)}
            className={`-mb-px min-h-10 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors duration-150 ${
              sel ? 'border-accent text-ink' : 'border-transparent text-ink-2 hover:border-edge hover:text-ink'
            }`}
          >
            {it.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({ idPrefix, tab, children, hidden }: { idPrefix: string; tab: string; children: ReactNode; hidden?: boolean }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${tab}`} aria-labelledby={`${idPrefix}-tab-${tab}`} tabIndex={-1} hidden={hidden} className="focus-visible:outline-offset-4">
      {children}
    </div>
  );
}

export function Field({ label, children, hint, htmlFor }: { label: string; children: ReactNode; hint?: string; htmlFor?: string }) {
  return (
    <div className="block min-w-0">
      <div className="mb-1 flex items-center gap-1">
        <label htmlFor={htmlFor} className="text-sm font-medium text-ink-2">
          {label}
        </label>
        {hint && <Hint text={hint} label={`About ${label.toLowerCase()}`} />}
      </div>
      {children}
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost'; size?: 'sm' | 'md'; ref?: Ref<HTMLButtonElement> };

export function Button({ children, variant = 'secondary', size = 'md', className = '', type = 'button', ...rest }: ButtonProps) {
  const sizing = size === 'sm' ? 'min-h-8 px-2.5 text-sm' : 'min-h-9 px-3.5 text-sm';
  const look =
    variant === 'primary'
      ? 'bg-accent text-accent-ink hover:bg-accent-hover'
      : variant === 'ghost'
        ? 'text-ink-2 hover:bg-surface-2 hover:text-ink'
        : 'border border-edge bg-surface text-ink hover:bg-surface-2';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${sizing} ${look} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

const TONE = {
  good: { cls: 'border-good/40 bg-good-wash', icon: CircleCheck, iconCls: 'text-good', word: 'Passed' },
  warn: { cls: 'border-warn/40 bg-warn-wash', icon: CircleAlert, iconCls: 'text-warn', word: 'Inconclusive' },
  bad: { cls: 'border-bad/40 bg-bad-wash', icon: CircleX, iconCls: 'text-bad', word: 'Failed' },
  info: { cls: 'border-line bg-surface-2', icon: Info, iconCls: 'text-ink-2', word: 'Note' },
} as const;

/** A finding or message. Tone is shown by an icon and a word, never by color alone. */
export function Notice({
  tone,
  title,
  children,
  className = '',
  role,
  action,
}: {
  tone: keyof typeof TONE;
  title?: string;
  children: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
  /** A button or two that resolve the message, such as Retry or Dismiss. */
  action?: ReactNode;
}) {
  const t = TONE[tone];
  return (
    <div role={role} className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm ${t.cls} ${className}`}>
      <t.icon size={16} className={`mt-0.5 shrink-0 ${t.iconCls}`} aria-hidden="true" />
      <p className="min-w-0 flex-1 text-ink">
        <b className="font-semibold">{title ?? t.word}.</b> {children}
      </p>
      {action && <div className="-my-1 flex shrink-0 flex-wrap items-center gap-1">{action}</div>}
    </div>
  );
}

/**
 * Numeric input that lets the user clear it and type freely. Each keystroke that forms an
 * in-range number is applied at once; anything else waits, with a short message, until blur
 * or Enter, when the value is clamped into range (or restored if the field was left empty).
 */
export function NumberInput({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  integer = false,
  className,
  describe,
  block = false,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max' | 'type'> & {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  integer?: boolean;
  /** Name used in the range message, e.g. "a period". Defaults to "a value". */
  describe?: string;
  /** Stretch to the container width (for full-width form fields). */
  block?: boolean;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const msgId = useId();
  // Follow outside changes (templates, imports, the optimizer) unless the user is typing here.
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const parse = (t: string) => (t.trim() === '' || t.trim() === '-' ? NaN : Number(t.replace(',', '.')));
  const n = parse(text);
  const inRange = Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n));
  const fmt = (x: number) => (Number.isFinite(x) ? String(x) : '');
  const rangeText =
    Number.isFinite(min) && Number.isFinite(max)
      ? `Use ${describe ?? 'a value'} from ${fmt(min)} to ${fmt(max)}${integer ? ', in whole numbers' : ''}.`
      : Number.isFinite(min)
        ? `Use ${describe ?? 'a value'} of ${fmt(min)} or more.`
        : `Use ${describe ?? 'a number'}.`;
  const commit = () => {
    let v = Number.isFinite(n) ? n : value;
    if (integer) v = Math.round(v);
    v = Math.min(max, Math.max(min, v));
    setText(String(v));
    if (v !== value) onChange(v);
  };
  const showMsg = focused && text.trim() !== '' && !inRange;
  return (
    <span className={block ? 'relative flex w-full' : 'relative inline-flex'}>
      <input
        {...rest}
        type="text"
        inputMode={integer && min >= 0 ? 'numeric' : 'decimal'}
        className={`${className ?? ''} ${showMsg ? 'border-bad' : ''}`}
        value={text}
        aria-invalid={showMsg || undefined}
        aria-describedby={[rest['aria-describedby'], showMsg ? msgId : null].filter(Boolean).join(' ') || undefined}
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          const v = parse(t);
          if (Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v)) && v !== value) onChange(v);
        }}
        onBlur={(e) => {
          setFocused(false);
          commit();
          rest.onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          rest.onKeyDown?.(e);
        }}
      />
      {showMsg && (
        <span id={msgId} role="status" className="absolute left-0 top-full z-20 mt-1 w-max max-w-[16rem] rounded-sm border border-bad/40 bg-surface px-2 py-1 text-xs text-ink shadow-pop">
          {rangeText}
        </span>
      )}
    </span>
  );
}

/** Shared tooltip shell for chart hover readouts. Values lead, labels follow; series are keyed by a short line. */
export function TooltipBox({ title, rows }: { title: ReactNode; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="min-w-44 rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-pop">
      <div className="mb-1 font-mono text-xs text-ink-2">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-2">
            {r.color && <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-mono font-medium text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string; kind?: 'line' | 'rect' | 'dashed' }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2" aria-label="Legend">
      {items.map((it) => (
        <li key={it.label} className="inline-flex items-center gap-1.5">
          {it.kind === 'rect' ? (
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ background: it.color }} />
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4 rounded-full"
              style={{ background: it.kind === 'dashed' ? `repeating-linear-gradient(90deg, ${it.color} 0 4px, transparent 4px 7px)` : it.color }}
            />
          )}
          {it.label}
        </li>
      ))}
    </ul>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton ${className}`} />;
}

/** Small switch between a chart and its data table. */
export function ViewToggle({ value, onChange, label }: { value: 'chart' | 'table'; onChange: (v: 'chart' | 'table') => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-edge p-0.5">
      {(['chart', 'table'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-7 rounded-sm px-2.5 text-sm capitalize transition-colors duration-150 ${value === v ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2 hover:text-ink'}`}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
