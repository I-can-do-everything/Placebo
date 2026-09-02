import type { Strategy } from '../core/strategy';
import { defaultStrategy } from '../core/strategy';

export interface Session {
  symbol: string;
  strategy: Strategy;
  startYear: number | null;
  endYear: number | null;
}

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export function encodeSession(s: Session): string {
  return `s=${encodeURIComponent(s.symbol)}&from=${s.startYear ?? ''}&to=${s.endYear ?? ''}&q=${toB64(JSON.stringify(s.strategy))}`;
}

export function isStrategy(x: any): x is Strategy {
  return (
    x &&
    typeof x.name === 'string' &&
    (x.side === 'long' || x.side === 'short') &&
    Array.isArray(x.entry?.rules) &&
    Array.isArray(x.exit?.rules) &&
    typeof x.risk === 'object' &&
    typeof x.costs === 'object' &&
    typeof x.sizePct === 'number'
  );
}

export function decodeSession(hash: string): Session {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  let strategy = defaultStrategy();
  try {
    const raw = q.get('q');
    if (raw) {
      const parsed = JSON.parse(fromB64(raw));
      if (isStrategy(parsed)) strategy = parsed;
    }
  } catch {
    /* ignore malformed links */
  }
  const sym = (q.get('s') ?? 'SPY').toUpperCase();
  const yr = (k: string) => (q.get(k) && Number.isFinite(+q.get(k)!) ? +q.get(k)! : null);
  return { symbol: /^[A-Z0-9.\-^=]{1,15}$/.test(sym) ? sym : 'SPY', strategy, startYear: yr('from'), endYear: yr('to') };
}
