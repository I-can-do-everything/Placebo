import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'placebo-theme';
const listeners = new Set<() => void>();
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

let pref: ThemePref = readPref();

const resolve = (p: ThemePref): Theme => (p === 'dark' || (p === 'system' && media?.matches) ? 'dark' : 'light');

/** Writes the resolved theme onto <html> synchronously, so anything that reads CSS variables afterwards sees the new values. */
function apply() {
  document.documentElement.setAttribute('data-theme', resolve(pref));
  listeners.forEach((l) => l());
}

media?.addEventListener('change', () => pref === 'system' && apply());
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    pref = readPref();
    apply();
  }
});

export function setThemePref(p: ThemePref) {
  pref = p;
  try {
    if (p === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch {
    /* storage can be disabled; the choice then lasts for this page view */
  }
  apply();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTheme(): { pref: ThemePref; theme: Theme } {
  const p = useSyncExternalStore(subscribe, () => pref);
  const theme = useSyncExternalStore(subscribe, () => resolve(pref));
  return { pref: p, theme };
}

/** Reads a design token (a CSS custom property on <html>) for canvas-based charts. */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}
