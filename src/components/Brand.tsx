/** The Placebo mark: a flat two-tone capsule. Cobalt is the strategy, vermilion the control. */
export function Mark({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className={className}>
      <g transform="rotate(-40 16 16)">
        <path d="M15 9.5H10a6.5 6.5 0 0 0 0 13h5z" fill="var(--accent)" />
        <path d="M17 9.5h5a6.5 6.5 0 0 1 0 13h-5z" fill="var(--control)" />
      </g>
    </svg>
  );
}

export function Wordmark({ href, label = 'Placebo', caption }: { href: string; label?: string; caption?: string }) {
  return (
    <a href={href} className="group flex min-h-10 items-center gap-2 rounded-md pr-1 text-ink">
      <Mark size={28} />
      <span className="display text-xl leading-none">{label}</span>
      {caption && <span className="hidden border-l border-line pl-2 text-sm text-ink-2 sm:inline">{caption}</span>}
    </a>
  );
}
