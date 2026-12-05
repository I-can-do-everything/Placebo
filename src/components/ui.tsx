import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';

/* Form fields share one look: a tonal surface with an ink-3 underline (3:1 or more on every surface). */
export const inputCls = 'field';
export const selectCls = 'field';
export const smallSel = 'field field-sm w-auto';
export const smallNum = 'field field-sm w-16 text-right font-mono';

/**
 * A titled region. A 1px ink rule over the title instead of a box, then space. The title is
 * 15px semibold, the optional subtitle 13px, so a view never needs more than its three sizes.
 */
export function Block({
  title,
  subtitle,
  right,
  children,
  className = '',
  id,
  headingLevel = 3,
  rule = true,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  headingLevel?: 2 | 3 | 4;
  rule?: boolean;
}) {
  const H = `h${headingLevel}` as 'h3';
  const hid = useId();
  return (
    <section id={id} aria-labelledby={title ? hid : undefined} className={`min-w-0 ${className}`}>
      {(title || right) && (
        <header className={`flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 pb-5 pt-3 ${rule ? 'border-t border-ink' : ''}`}>
          <div className="min-w-0 max-w-[46rem]">
            {title && (
              <H id={hid} className="text-base font-semibold text-ink">
                {title}
              </H>
            )}
            {subtitle && <p className="mt-1 text-sm text-ink-3">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

/** A numbered figure: a hairline title row, the chart, then "Figure N." and the caption. */
export function Figure({
  n,
  title,
  readout,
  caption,
  children,
  className = '',
  headingLevel = 3,
  id,
  rule = true,
}: {
  rule?: boolean;
  n?: number;
  title?: ReactNode;
  readout?: ReactNode;
  caption?: ReactNode;
  children: ReactNode;
  className?: string;
  headingLevel?: 2 | 3 | 4;
  id?: string;
}) {
  const H = `h${headingLevel}` as 'h3';
  return (
    <figure id={id} className={`min-w-0 ${className}`}>
      {(title || readout) && (
        <div className={`flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 pb-6 ${rule ? 'border-t border-ink pt-3' : ''}`}>
          {title && <H className="text-base font-semibold text-ink">{title}</H>}
          {readout && <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-sm text-ink-3">{readout}</div>}
        </div>
      )}
      {children}
      {caption && (
        <figcaption className="mt-3 max-w-[48rem] text-sm text-ink-3">
          {n != null && <b className="font-semibold text-ink">Figure {n}. </b>}
          {caption}
        </figcaption>
      )}
    </figure>
  );
}

/** "Table N." caption for hairline tables. */
export function TableCaption({ n, children, className = '', sr = false }: { n?: number; children: ReactNode; className?: string; sr?: boolean }) {
  return (
    <caption className={sr ? 'sr-only' : `caption-top pb-4 text-left text-sm text-ink-3 ${className}`}>
      {n != null && <b className="font-semibold text-ink">Table {n}. </b>}
      {children}
    </caption>
  );
}

/**
 * A table that may scroll sideways on narrow screens. Its caption is set above the scrolling
 * region, so it wraps to the screen instead of being cut off with the columns; the table keeps
 * the same words in a screen-reader-only <caption> (pass it as `TableCaption sr`).
 */
export function ScrollTable({ n, caption, label, children, className = '' }: { n?: number; caption: ReactNode; label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p aria-hidden="true" className="max-w-[48rem] pb-4 text-sm text-ink-3">
        {n != null && <b className="font-semibold text-ink">Table {n}. </b>}
        {caption}
      </p>
      <div className="scroll-thin overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        {children}
      </div>
    </div>
  );
}

/** The evidence list: hairline rows, a label on the left, a mono value on the right, a 13px comparison under it. */
export function Evidence({ title, rows, footer, headingLevel = 2 }: { title: string; rows: { label: ReactNode; value: ReactNode; sub?: ReactNode; subValue?: ReactNode }[]; footer?: ReactNode; headingLevel?: 2 | 3 }) {
  const H = `h${headingLevel}` as 'h2';
  return (
    <section aria-label={title} className="min-w-0">
      <H className="border-b border-ink pb-3 text-base font-semibold text-ink">{title}</H>
      <dl>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_auto] gap-x-4 border-b border-rule py-3">
            <dt className="text-ink-2">{r.label}</dt>
            <dd className="text-right font-mono text-ink">{r.value}</dd>
            {(r.sub || r.subValue) && (
              <dd className="col-span-2 flex justify-between gap-4 text-sm text-ink-3">
                <span>{r.sub}</span>
                <span className="font-mono">{r.subValue}</span>
              </dd>
            )}
          </div>
        ))}
      </dl>
      {footer && <div className="mt-4">{footer}</div>}
    </section>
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
      const w = Math.min(288, window.innerWidth - 24);
      setPos({ left: Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)), top: r.bottom + 8 });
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
      className="inline-flex align-middle"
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
          if (pinned) close();
          else {
            show();
            setPinned(true);
          }
        }}
        className="-my-1 inline-flex h-6 w-6 items-center justify-center rounded-sm text-ink-3 transition-colors duration-150 hover:text-ink"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M7 6.2v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="7" cy="4.1" r="0.85" fill="currentColor" />
        </svg>
      </button>
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        style={pos ? { left: pos.left, top: pos.top } : undefined}
        className="fixed z-50 w-[min(18rem,calc(100vw-24px))] rounded border border-rule bg-paper-3 px-4 py-3 text-sm font-normal normal-case tracking-normal text-ink-2 shadow-pop"
      >
        {text}
      </span>
    </span>
  );
}

/** WAI-ARIA tabs with arrow-key, Home and End navigation. The active tab has a 2px ink underline. */
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  label,
  idPrefix,
  meta,
}: {
  value: T;
  onChange: (v: T) => void;
  /** `short` replaces the label when the row is too narrow for the full set. */
  items: { key: T; label: ReactNode; short?: ReactNode; count?: ReactNode }[];
  label: string;
  idPrefix: string;
  meta?: ReactNode;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const listRef = useRef<HTMLDivElement>(null);
  // Which edges have tabs scrolled out of view, so the row never looks complete when it is not.
  const [edges, setEdges] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [items.length]);
  useEffect(() => {
    // Bring the selected tab into the row horizontally only; never scroll the page.
    const el = listRef.current;
    const b = refs.current[value];
    if (!el || !b) return;
    const pad = 40;
    if (b.offsetLeft - pad < el.scrollLeft) el.scrollLeft = Math.max(0, b.offsetLeft - pad);
    else if (b.offsetLeft + b.offsetWidth + pad > el.scrollLeft + el.clientWidth) el.scrollLeft = b.offsetLeft + b.offsetWidth + pad - el.clientWidth;
  }, [value]);
  const fade = 40;
  const mask =
    edges.left || edges.right
      ? `linear-gradient(to right, ${edges.left ? `transparent 0, #000 ${fade}px` : '#000 0'}, ${edges.right ? `#000 calc(100% - ${fade}px), transparent 100%` : '#000 100%'})`
      : undefined;
  const nudge = (dir: 1 | -1) => listRef.current?.scrollBy({ left: dir * 240, behavior: 'smooth' });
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
    <div className="@container flex items-stretch border-b border-rule">
      {edges.left && (
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(-1)} className="-mb-px flex h-14 w-8 shrink-0 items-center justify-start text-ink-3 hover:text-ink">
          <span className="inline-block h-[7px] w-[7px] rotate-135 border-b-[1.5px] border-r-[1.5px] border-current" />
        </button>
      )}
      <div
        ref={listRef}
        className="scroll-none relative -mb-px flex min-w-0 flex-1 gap-6 overflow-x-auto @min-[50rem]:gap-7"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        role="tablist"
        aria-label={label}
        onKeyDown={onKey}
      >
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
              // A short label keeps the full name for assistive technology; the visible word is part of it.
              aria-label={it.short && typeof it.label === 'string' ? it.label : undefined}
              onClick={() => onChange(it.key)}
              className={`flex h-14 shrink-0 items-center whitespace-nowrap border-b-2 font-medium transition-colors duration-150 focus-visible:outline-offset-[-2px] ${
                sel ? 'border-ink text-ink' : 'border-transparent text-ink-3 hover:text-ink'
              }`}
            >
              {it.short ? (
                <>
                  <span className="@min-[50rem]:hidden">{it.short}</span>
                  <span className="hidden @min-[50rem]:inline">{it.label}</span>
                </>
              ) : (
                it.label
              )}
              {it.count != null && <span className="ml-2 font-mono text-sm text-ink-3">{it.count}</span>}
            </button>
          );
        })}
      </div>
      {edges.right && (
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => nudge(1)} className="-mb-px flex h-14 w-8 shrink-0 items-center justify-end text-ink-3 hover:text-ink">
          <span className="inline-block h-[7px] w-[7px] -rotate-45 border-b-[1.5px] border-r-[1.5px] border-current" />
        </button>
      )}
      {meta && <div className="hidden shrink-0 items-center pl-6 font-mono text-sm text-ink-3 2xl:flex">{meta}</div>}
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

export function Field({ label, children, hint, htmlFor, className = '' }: { label: string; children: ReactNode; hint?: string; htmlFor?: string; className?: string }) {
  return (
    <div className={`block min-w-0 ${className}`}>
      <div className="mb-1 flex items-center gap-1">
        <label htmlFor={htmlFor} className="text-sm text-ink-3">
          {label}
        </label>
        {hint && <Hint text={hint} label={`About ${label.toLowerCase()}`} />}
      </div>
      {children}
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'text' | 'quiet'; size?: 'sm' | 'md'; ref?: Ref<HTMLButtonElement> };

/**
 * One primary action per view: a 4px petrol rectangle, 40 or 48px tall. Everything else is
 * text: `text` is underlined like a link, `quiet` is plain ink-2 for toolbars and headers.
 */
export function Button({ children, variant = 'text', size = 'sm', className = '', type = 'button', ...rest }: ButtonProps) {
  const look =
    variant === 'primary'
      ? `${size === 'md' ? 'h-12 px-6' : 'h-10 px-4'} rounded bg-brand font-semibold text-on-brand hover:bg-brand-hover disabled:opacity-50`
      : variant === 'quiet'
        ? 'min-h-10 font-medium text-ink-2 hover:text-ink disabled:opacity-50'
        : 'min-h-8 font-medium text-ink underline decoration-rule-2 decoration-1 underline-offset-[5px] hover:decoration-ink disabled:text-ink-3 disabled:no-underline';
  return (
    <button type={type} className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap transition-colors duration-150 ${look} ${className}`} {...rest}>
      {children}
    </button>
  );
}

const TONE = {
  good: { word: 'Passed', ink: 'text-brand' },
  warn: { word: 'Inconclusive', ink: 'text-warn' },
  bad: { word: 'Failed', ink: 'text-bad' },
  info: { word: 'Note', ink: 'text-ink' },
} as const;

/**
 * A finding or message, set like the Verdict tab: one calm sentence in ink with a 13px line
 * under it, and no side bar or icon. The words carry the state. Status colour is kept for the
 * few messages that are real problems (errors announced as alerts, or `flag`), and then only on
 * the sentence itself.
 */
export function Notice({
  tone,
  title,
  children,
  className = '',
  role,
  action,
  flag = false,
}: {
  tone: keyof typeof TONE;
  title?: string;
  children: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
  action?: ReactNode;
  /** Colour the sentence in the tone's ink: only for a real problem the reader must act on. */
  flag?: boolean;
}) {
  const t = TONE[tone];
  const ink = flag || role === 'alert' ? t.ink : 'text-ink';
  return (
    <div role={role} className={`max-w-[48rem] ${className}`}>
      <p className={`font-medium ${ink}`}>{title ?? t.word}.</p>
      <p className="mt-1 text-sm text-ink-2">{children}</p>
      {action && <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">{action}</div>}
    </div>
  );
}

/** A message that floats at the bottom of the screen until dismissed. */
export function Toast({ tone, title, children, onDismiss }: { tone: keyof typeof TONE; title: string; children: ReactNode; onDismiss: () => void }) {
  const t = TONE[tone];
  return (
    <div className="rise pointer-events-auto w-full max-w-[26rem] rounded border border-rule bg-paper-3 px-5 py-4 shadow-pop">
      <p className={`font-medium ${tone === 'bad' ? t.ink : 'text-ink'}`}>{title}</p>
      <p className="mt-1 text-sm text-ink-2">{children}</p>
      <div className="mt-2 flex justify-end">
        <Button onClick={onDismiss} aria-label={`Dismiss: ${title}`} className="text-sm">
          Dismiss
        </Button>
      </div>
    </div>
  );
}

/** The CSS chevron used by disclosure rows and menus. */
export function Chevron({ open = false, down = false }: { open?: boolean; down?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`ml-2.5 inline-block h-[7px] w-[7px] border-b-[1.5px] border-r-[1.5px] border-ink-3 transition-transform duration-150 ${
        down || open ? 'relative -top-[3px] rotate-45' : '-rotate-45'
      }`}
    />
  );
}

/** A hairline row that opens a section below it. Advanced settings live behind these. */
export function Disclosure({ label, value, children, defaultOpen = false, id }: { label: ReactNode; value?: ReactNode; children: ReactNode; defaultOpen?: boolean; id?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const pid = useId();
  return (
    <div className="border-b border-rule" id={id}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={pid}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-12 w-full items-center justify-between gap-4 text-left text-ink-2 hover:text-ink"
      >
        <span>{label}</span>
        <span className="flex items-center font-mono text-sm text-ink">
          {value}
          <Chevron open={open} />
        </span>
      </button>
      <div id={pid} hidden={!open} className="pb-5">
        {children}
      </div>
    </div>
  );
}

/**
 * A floating panel tied to the control that opened it: the one thing in the system with a
 * shadow. Non-modal: focus moves in, Escape or a click outside closes it and focus returns.
 */
export function Popover({
  anchor,
  open,
  onClose,
  label,
  children,
  width = 320,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const w = Math.min(width, window.innerWidth - 24);
      const h = ref.current?.offsetHeight ?? 240;
      const below = window.innerHeight - a.bottom - 12;
      const above = a.top - 12;
      const top = below >= Math.min(h, 320) || below >= above ? a.bottom + 8 : Math.max(12, a.top - 8 - h);
      const maxH = top > a.top ? below - 8 : above - 8;
      setPos({ left: Math.max(12, Math.min(window.innerWidth - w - 12, a.left)), top, maxH: Math.max(160, maxH) });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor, width]);

  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    // A field marked data-autofocus wins over whatever control comes first in the panel.
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('input, select, textarea, button, [tabindex="0"]');
    first?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        anchor.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (el && !el.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target as Node;
      if (el && !el.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('focusin', onFocus);
    };
  }, [open, onClose, anchor]);

  if (!open) return null;
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width: Math.min(width, typeof window !== 'undefined' ? window.innerWidth - 24 : width), maxHeight: pos?.maxH }}
      className="rise scroll-thin fixed z-50 overflow-y-auto rounded border border-rule bg-paper-3 py-2 text-base text-ink shadow-pop"
    >
      {children}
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
        className={className ?? ''}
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
        <span id={msgId} role="status" className="absolute left-0 top-full z-20 mt-1 w-max max-w-[16rem] rounded border border-rule bg-paper-3 px-3 py-1.5 text-sm text-ink shadow-pop">
          {rangeText}
        </span>
      )}
    </span>
  );
}

/** Shared tooltip shell for chart hover readouts. Values lead, labels follow; series are keyed by a short line. */
export function TooltipBox({ title, rows }: { title: ReactNode; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="min-w-48 rounded border border-rule bg-paper-3 px-4 py-3 text-sm shadow-pop">
      <div className="mb-1 font-mono text-ink-3">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-ink-2">
            {r.color && <span className="inline-block h-0.5 w-4" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-mono text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string; kind?: 'line' | 'rect' | 'dashed' | 'dotted' | 'dot' | 'ring' }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2" aria-label="Legend">
      {items.map((it) => (
        <li key={it.label} className="inline-flex items-center gap-2">
          {it.kind === 'rect' ? (
            <span aria-hidden="true" className="inline-block h-2.5 w-1.5 opacity-60" style={{ background: it.color }} />
          ) : it.kind === 'dot' ? (
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: it.color }} />
          ) : it.kind === 'ring' ? (
            <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full border-[1.5px]" style={{ borderColor: it.color }} />
          ) : (
            <span
              aria-hidden="true"
              className="inline-block h-0.5 w-4"
              style={{
                background:
                  it.kind === 'dashed'
                    ? `repeating-linear-gradient(90deg, ${it.color} 0 4px, transparent 4px 7px)`
                    : it.kind === 'dotted'
                      ? `repeating-linear-gradient(90deg, ${it.color} 0 2px, transparent 2px 4px)`
                      : it.color,
              }}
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

/** Switch between a chart and its data table, as two text buttons. */
export function ViewToggle({ value, onChange, label }: { value: 'chart' | 'table'; onChange: (v: 'chart' | 'table') => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex items-center gap-4 text-sm">
      {(['chart', 'table'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-8 border-b-2 capitalize transition-colors duration-150 ${value === v ? 'border-ink font-medium text-ink' : 'border-transparent text-ink-3 hover:text-ink'}`}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

/** A progress hairline with a mono percentage. */
export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex min-w-48 flex-1 items-center gap-3 text-sm text-ink-3">
      <div className="h-0.5 flex-1 bg-rule" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
        <div className="h-0.5 bg-brand transition-[width] duration-150" style={{ width: `${value * 100}%` }} />
      </div>
      <span className="w-10 text-right font-mono">{Math.round(value * 100)}%</span>
    </div>
  );
}
