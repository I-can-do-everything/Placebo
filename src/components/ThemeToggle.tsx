import { setThemePref, useTheme } from '../lib/theme';

/**
 * A text button that names the theme it switches to. Until it is pressed the page follows the
 * system setting; the choice is then remembered in localStorage.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      onClick={() => setThemePref(next)}
      className={`inline-flex min-h-10 shrink-0 items-center font-medium text-ink-2 transition-colors duration-150 hover:text-ink ${className}`}
    >
      {next === 'dark' ? 'Dark' : 'Light'}
      <span className="sr-only"> theme</span>
    </button>
  );
}
