/** toFixed without "-0.0": values that round to zero print unsigned. */
const fixed = (x: number, digits: number) => {
  const s = x.toFixed(digits);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
};
export const pct = (x: number | null | undefined, digits = 1) => (x == null || !Number.isFinite(x) ? '—' : `${fixed(x * 100, digits)}%`);
export const signedPct = (x: number | null | undefined, digits = 1) => {
  if (x == null || !Number.isFinite(x)) return '—';
  const s = fixed(x * 100, digits);
  return `${x > 0 && !/^0\.?0*$/.test(s) ? '+' : ''}${s}%`;
};
export const num = (x: number | null | undefined, digits = 2) => (x == null ? '—' : x === Infinity ? '∞' : !Number.isFinite(x) ? '—' : fixed(x, digits));
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = (x: number) => (Number.isFinite(x) ? usd.format(x) : '—');
export const dayISO = (d: number) => new Date(d * 86400000).toISOString().slice(0, 10);
