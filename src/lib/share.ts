import type { Strategy } from '../core/strategy';
import { defaultStrategy } from '../core/strategy';
import { checkStrategy } from './validate';
import { isInterval, type Interval } from '../core/timeframe';

export interface Session {
  /** A ticker such as SPY, or "@NAME" for a CSV the user uploaded (never sent to the data service). */
  symbol: string;
  strategy: Strategy;
  startYear: number | null;
  endYear: number | null;
  /** Bar size. Daily links leave it out, so links made before bar sizes existed still open. */
  interval: Interval;
}

/** A problem found while reading a link, phrased for a notice. */
export interface LinkIssue {
  tone: 'bad' | 'warn';
  title: string;
  text: string;
}

const TICKER_RE = /^[A-Z0-9.\-^=]{1,15}$/;
const UPLOAD_RE = /^@[A-Z0-9.\-]{1,24}$/;

export const isUploadSymbol = (s: string) => s.startsWith('@');
/** What to show for a session symbol: the ticker, or the uploaded file's short name. */
export const displaySymbol = (s: string) => (isUploadSymbol(s) ? s.slice(1) : s);
export const isValidSessionSymbol = (s: string) => TICKER_RE.test(s) || UPLOAD_RE.test(s);

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));

export function encodeSession(s: Session): string {
  return `s=${encodeURIComponent(s.symbol)}${s.interval && s.interval !== '1d' ? `&i=${s.interval}` : ''}&from=${s.startYear ?? ''}&to=${s.endYear ?? ''}&q=${toB64(JSON.stringify(s.strategy))}`;
}

/** True when a hash or query string carries a strategy (q=), as every real share link does. */
export const hasSession = (hashOrQuery: string) => new URLSearchParams(hashOrQuery.replace(/^[#?]/, '')).has('q');

export function decodeSessionChecked(hash: string): { session: Session; issue: LinkIssue | null } {
  const q = new URLSearchParams(hash.replace(/^[#?]/, ''));
  let strategy = defaultStrategy();
  let issue: LinkIssue | null = null;
  const raw = q.get('q');
  if (raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fromB64(raw));
    } catch {
      parsed = undefined;
    }
    const check = parsed === undefined ? ({ ok: false, reason: 'it is not readable' } as const) : checkStrategy(parsed);
    if (check.ok) {
      strategy = check.strategy;
      if (check.adjusted.length)
        issue = {
          tone: 'warn',
          title: 'Some settings in this link were out of range',
          text: `They were moved to the nearest allowed value: ${check.adjusted.join('; ')}. Check the rules before relying on the result.`,
        };
    } else
      issue = {
        tone: 'bad',
        title: 'This link does not hold a valid strategy',
        text: `The strategy in it could not be used because ${check.reason}. The Golden Cross template is loaded instead, so you can start from there.`,
      };
  }
  const sym = (q.get('s') ?? 'SPY').trim().toUpperCase();
  const yr = (k: string) => {
    const v = q.get(k);
    if (!v) return null;
    const n = Math.round(+v);
    return Number.isFinite(n) && n >= 1800 && n <= 3000 ? n : null;
  };
  let startYear = yr('from');
  let endYear = yr('to');
  if (startYear != null && endYear != null && startYear > endYear) [startYear, endYear] = [endYear, startYear];
  const i = q.get('i');
  const interval: Interval = isInterval(i) ? i : '1d';
  if (i && !isInterval(i) && !issue)
    issue = { tone: 'warn', title: 'The bar size in this link is not one Placebo offers', text: 'Daily bars are used instead. Choose hourly, weekly or monthly bars in step 1 if that is what the link meant.' };
  return { session: { symbol: isValidSessionSymbol(sym) ? sym : 'SPY', strategy, startYear, endYear, interval }, issue };
}

export function decodeSession(hash: string): Session {
  return decodeSessionChecked(hash).session;
}
