import { Monitor, Moon, Sun } from 'lucide-react';
import { setThemePref, useTheme, type ThemePref } from '../lib/theme';

const OPTIONS: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** Three-way theme switch: follow the system, or force light or dark. Remembered in localStorage. */
export function ThemeToggle({ showLabels = false }: { showLabels?: boolean }) {
  const { pref } = useTheme();
  return (
    <div role="radiogroup" aria-label="Color theme" className="inline-flex shrink-0 rounded-md border border-edge p-0.5">
      {OPTIONS.map((o) => {
        const on = pref === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={showLabels ? undefined : `${o.label} theme`}
            title={`${o.label} theme`}
            onClick={() => setThemePref(o.value)}
            onKeyDown={(e) => {
              const i = OPTIONS.findIndex((x) => x.value === pref);
              const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = OPTIONS[(i + d + OPTIONS.length) % OPTIONS.length];
              setThemePref(next.value);
              (e.currentTarget.parentElement?.children[OPTIONS.indexOf(next)] as HTMLElement | undefined)?.focus();
            }}
            tabIndex={on ? 0 : -1}
            className={`inline-flex min-h-7 min-w-7 items-center justify-center gap-1.5 rounded-sm px-1.5 text-sm transition-colors duration-150 ${
              on ? 'bg-surface-2 text-ink' : 'text-ink-3 hover:text-ink'
            }`}
          >
            <o.icon size={15} aria-hidden="true" />
            {showLabels && <span>{o.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
