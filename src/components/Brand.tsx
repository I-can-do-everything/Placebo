/**
 * The Placebo mark: a small dot plot. Grey dots stack like a distribution of placebo runs, and
 * one petrol dot sits above and to the right of them: the rule, beating chance.
 */
export function Mark({ size = 24, className = '', inverse = false }: { size?: number; className?: string; inverse?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={`block shrink-0 ${className}`}>
      <g fill={inverse ? 'var(--foot-dot)' : 'var(--dot)'}>
        <circle cx="3" cy="20" r="1.7" />
        <circle cx="7" cy="20" r="1.7" />
        <circle cx="7" cy="16" r="1.7" />
        <circle cx="11" cy="20" r="1.7" />
        <circle cx="11" cy="16" r="1.7" />
        <circle cx="11" cy="12" r="1.7" />
        <circle cx="15" cy="20" r="1.7" />
        <circle cx="15" cy="16" r="1.7" />
      </g>
      <circle cx="20" cy="5.5" r="2.7" fill={inverse ? 'var(--foot-strip)' : 'var(--brand)'} />
    </svg>
  );
}

export function Wordmark({ href, label = 'Placebo', small = false, inverse = false }: { href: string; label?: string; small?: boolean; inverse?: boolean }) {
  return (
    <a
      href={href}
      className={`inline-flex min-h-10 shrink-0 items-center gap-2.5 font-semibold tracking-[-0.01em] no-underline ${small ? 'text-[18px]' : 'text-[20px]'} ${inverse ? 'text-foot-ink' : 'text-ink'}`}
    >
      <Mark size={small ? 22 : 24} inverse={inverse} />
      {label}
    </a>
  );
}
