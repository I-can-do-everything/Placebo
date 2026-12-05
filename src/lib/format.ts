/** The typographic minus sign. On screen, negatives use it; files for other programs keep ASCII. */
export const MINUS = '\u2212';
/** Swap a leading ASCII hyphen for the minus sign. */
export const minus = (s: string) => (s.startsWith('-') ? MINUS + s.slice(1) : s);

/** toFixed without "-0.0" (values that round to zero print unsigned), with a true minus sign. */
const fixed = (x: number, digits: number) => {
  const s = x.toFixed(digits);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : minus(s);
};
export const pct = (x: number | null | undefined, digits = 1) => (x == null || !Number.isFinite(x) ? '—' : `${fixed(x * 100, digits)}%`);
export const signedPct = (x: number | null | undefined, digits = 1) => {
  if (x == null || !Number.isFinite(x)) return '—';
  const s = fixed(x * 100, digits);
  return `${x > 0 && !/^0\.?0*$/.test(s) ? '+' : ''}${s}%`;
};
export const num = (x: number | null | undefined, digits = 2) => (x == null ? '—' : x === Infinity ? '∞' : !Number.isFinite(x) ? '—' : fixed(x, digits));
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = (x: number) => (Number.isFinite(x) ? minus(usd.format(x)) : '—');
export const dayISO = (d: number) => new Date(d * 86400000).toISOString().slice(0, 10);

/** $120k, $12k, $5.2k, $1.25M for chart axes: no trailing zeros, so ticks carry no ".0" noise. */
export const compactUsd = (v: number) => {
  const a = Math.abs(v);
  const trim = (x: string) => (x.includes('.') ? x.replace(/0+$/, '').replace(/\.$/, '') : x);
  const out = a >= 1e6 ? `$${trim((a / 1e6).toFixed(2))}M` : a >= 1e5 ? `$${(a / 1e3).toFixed(0)}k` : a >= 1e3 ? `$${trim((a / 1e3).toFixed(1))}k` : `$${a.toFixed(0)}`;
  return v < 0 && out !== '$0' ? MINUS + out : out;
};
