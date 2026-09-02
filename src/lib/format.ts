export const pct = (x: number | null | undefined, digits = 1) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(digits)}%`);
export const signedPct = (x: number | null | undefined, digits = 1) =>
  x == null || !Number.isFinite(x) ? '—' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(digits)}%`;
export const num = (x: number | null | undefined, digits = 2) => (x == null ? '—' : x === Infinity ? '∞' : !Number.isFinite(x) ? '—' : x.toFixed(digits));
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = (x: number) => (Number.isFinite(x) ? usd.format(x) : '—');
export const dayISO = (d: number) => new Date(d * 86400000).toISOString().slice(0, 10);
