import { INDICATOR_MAP, type OHLCV } from './indicators';

export type PriceField = 'open' | 'high' | 'low' | 'close' | 'volume';

export type Operand =
  | { type: 'price'; field: PriceField }
  | { type: 'indicator'; id: string; params: number[]; output: string }
  | { type: 'number'; value: number };

export type Comparator = 'crossesAbove' | 'crossesBelow' | 'gt' | 'lt';

export interface Condition {
  left: Operand;
  op: Comparator;
  right: Operand;
}

export interface RuleGroup {
  logic: 'all' | 'any';
  rules: Condition[];
}

export interface Strategy {
  name: string;
  side: 'long' | 'short';
  entry: RuleGroup;
  exit: RuleGroup;
  risk: {
    /** Percent below (long) / above (short) entry. null = off. */
    stopLossPct: number | null;
    takeProfitPct: number | null;
    trailingStopPct: number | null;
    /** Exit after N bars in the trade. */
    maxBars: number | null;
  };
  /** Percent of equity per trade (1-100). */
  sizePct: number;
  costs: { commissionBps: number; slippageBps: number };
}

export const COMPARATOR_LABEL: Record<Comparator, string> = {
  crossesAbove: 'crosses above',
  crossesBelow: 'crosses below',
  gt: 'is above',
  lt: 'is below',
};

export function operandLabel(o: Operand): string {
  if (o.type === 'number') return String(o.value);
  if (o.type === 'price') return o.field[0].toUpperCase() + o.field.slice(1);
  const def = INDICATOR_MAP[o.id];
  const name = def?.label ?? o.id;
  const p = o.params.length ? `(${o.params.join(', ')})` : '';
  const out = def && def.outputs.length > 1 ? ` ${o.output}` : '';
  return `${name}${p}${out}`;
}

export const operandKey = (o: Operand) =>
  o.type === 'indicator' ? `${o.id}|${o.params.join(',')}|${o.output}` : o.type === 'price' ? `price|${o.field}` : `num|${o.value}`;

/** Computes and memoizes series for operands over a fixed bar set. */
export class SeriesCache {
  private ind = new Map<string, Record<string, number[]>>();
  /** Per-operand shortcut, so rule checks inside loops skip building the lookup key. */
  private byOperand = new WeakMap<Operand, number[]>();
  constructor(public bars: OHLCV) {}

  get(o: Operand): number[] | number {
    if (o.type === 'number') return o.value;
    const hit = this.byOperand.get(o);
    if (hit) return hit;
    const s = this.lookup(o);
    this.byOperand.set(o, s);
    return s;
  }

  private lookup(o: Exclude<Operand, { type: 'number' }>): number[] {
    if (o.type === 'price') {
      const f = { open: 'o', high: 'h', low: 'l', close: 'c', volume: 'v' }[o.field] as keyof OHLCV;
      return this.bars[f];
    }
    const def = INDICATOR_MAP[o.id];
    if (!def) throw new Error(`Unknown indicator ${o.id}`);
    const key = `${o.id}|${o.params.join(',')}`;
    let res = this.ind.get(key);
    if (!res) {
      res = def.compute(this.bars, o.params);
      this.ind.set(key, res);
    }
    const series = res[o.output] ?? res[def.outputs[0]];
    return series;
  }
}

const at = (s: number[] | number, t: number) => (typeof s === 'number' ? s : s[t]);

/**
 * Compares two values, treating them as equal when they agree to about ten significant digits.
 * Indicators reach exact ties (a close equal to its own 20-day average, say) through different
 * rounding paths, so without this a rule could fire or not on the last binary digit; the check
 * against TA-Lib found such cases on 16 of 8.7 million bars.
 */
export function compareValues(a: number, b: number): -1 | 0 | 1 {
  const d = a - b;
  if (Math.abs(d) <= 1e-10 * Math.max(Math.abs(a), Math.abs(b))) return 0;
  return d > 0 ? 1 : -1;
}

export function evalCondition(cache: SeriesCache, c: Condition, t: number): boolean {
  const L = cache.get(c.left);
  const R = cache.get(c.right);
  const l = at(L, t);
  const r = at(R, t);
  if (Number.isNaN(l) || Number.isNaN(r)) return false;
  switch (c.op) {
    case 'gt':
      return compareValues(l, r) > 0;
    case 'lt':
      return compareValues(l, r) < 0;
    case 'crossesAbove': {
      if (t === 0) return false;
      const lp = at(L, t - 1);
      const rp = at(R, t - 1);
      return !Number.isNaN(lp) && !Number.isNaN(rp) && compareValues(lp, rp) <= 0 && compareValues(l, r) > 0;
    }
    case 'crossesBelow': {
      if (t === 0) return false;
      const lp = at(L, t - 1);
      const rp = at(R, t - 1);
      return !Number.isNaN(lp) && !Number.isNaN(rp) && compareValues(lp, rp) >= 0 && compareValues(l, r) < 0;
    }
  }
}

export function evalGroup(cache: SeriesCache, g: RuleGroup, t: number): boolean {
  if (!g.rules.length) return false;
  return g.logic === 'all' ? g.rules.every((c) => evalCondition(cache, c, t)) : g.rules.some((c) => evalCondition(cache, c, t));
}

/** All indicator operands referenced by a strategy (for charting). */
export function strategyIndicators(s: Strategy): Extract<Operand, { type: 'indicator' }>[] {
  const out = new Map<string, Extract<Operand, { type: 'indicator' }>>();
  for (const g of [s.entry, s.exit])
    for (const c of g.rules)
      for (const o of [c.left, c.right]) if (o.type === 'indicator') out.set(operandKey(o), o);
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Tunable parameters (for the optimizer)
// ---------------------------------------------------------------------------
export interface ParamRef {
  id: string;
  label: string;
  get: (s: Strategy) => number;
  set: (s: Strategy, v: number) => Strategy;
  min: number;
  max: number;
  step: number;
}

const clone = (s: Strategy): Strategy => structuredClone(s);

/**
 * Tunable parameters. Indicator operands with identical settings are LINKED:
 * tuning "SMA(50) period" changes every SMA(50) in entry and exit rules alike,
 * so crossover strategies stay consistent.
 */
export function tunableParams(s: Strategy): ParamRef[] {
  const refs: ParamRef[] = [];
  type Pos = { gk: 'entry' | 'exit'; ri: number; side: 'left' | 'right' };
  type IndOp = Extract<Operand, { type: 'indicator' }>;
  type NumOp = Extract<Operand, { type: 'number' }>;
  const groups = new Map<string, { id: string; params: number[]; positions: Pos[] }>();
  (['entry', 'exit'] as const).forEach((gk) =>
    s[gk].rules.forEach((c, ri) =>
      (['left', 'right'] as const).forEach((side) => {
        const o = c[side];
        if (o.type !== 'indicator' || !INDICATOR_MAP[o.id]) return;
        const key = `${o.id}|${o.params.join(',')}`;
        const g = groups.get(key) ?? { id: o.id, params: [...o.params], positions: [] };
        g.positions.push({ gk, ri, side });
        groups.set(key, g);
      }),
    ),
  );
  for (const g of groups.values()) {
    const def = INDICATOR_MAP[g.id];
    def.params.forEach((p, pi) => {
      const first = g.positions[0];
      refs.push({
        id: `${first.gk}.${first.ri}.${first.side}#${pi}`, // position-based: stable while values change
        label: `${def.label}(${g.params.join(', ')}) ${p.label.toLowerCase()}`,
        get: (st) => (st[first.gk].rules[first.ri][first.side] as IndOp).params[pi],
        set: (st, v) => {
          const n = clone(st);
          for (const pos of g.positions) (n[pos.gk].rules[pos.ri][pos.side] as IndOp).params[pi] = v;
          return n;
        },
        min: p.min,
        max: p.max,
        step: p.step,
      });
    });
  }
  (['entry', 'exit'] as const).forEach((gk) =>
    s[gk].rules.forEach((c, ri) =>
      (['left', 'right'] as const).forEach((side) => {
        if (c[side].type !== 'number') return;
        refs.push({
          id: `${gk}.${ri}.${side}.value`,
          label: `${gk === 'entry' ? 'Entry' : 'Exit'} #${ri + 1} threshold (${operandLabel(c[side === 'left' ? 'right' : 'left'])})`,
          get: (st) => (st[gk].rules[ri][side] as NumOp).value,
          set: (st, v) => {
            const n = clone(st);
            (n[gk].rules[ri][side] as NumOp).value = v;
            return n;
          },
          min: -1000,
          max: 1000,
          step: 1,
        });
      }),
    ),
  );
  (['stopLossPct', 'takeProfitPct', 'trailingStopPct', 'maxBars'] as const).forEach((k) => {
    if (s.risk[k] != null)
      refs.push({
        id: `risk.${k}`,
        label: { stopLossPct: 'Stop loss %', takeProfitPct: 'Take profit %', trailingStopPct: 'Trailing stop %', maxBars: 'Max bars in trade' }[k],
        get: (st) => st.risk[k] ?? 0,
        set: (st, v) => {
          const n = clone(st);
          n.risk[k] = v;
          return n;
        },
        min: k === 'maxBars' ? 1 : 0.5,
        max: k === 'maxBars' ? 500 : 100,
        step: k === 'maxBars' ? 1 : 0.5,
      });
  });
  return refs;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
const ind = (id: string, params: number[], output = 'value'): Operand => ({ type: 'indicator', id, params, output });
const price = (field: PriceField = 'close'): Operand => ({ type: 'price', field });
const num = (value: number): Operand => ({ type: 'number', value });

const base = (): Omit<Strategy, 'name' | 'entry' | 'exit'> => ({
  side: 'long',
  risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: null },
  sizePct: 100,
  costs: { commissionBps: 1, slippageBps: 2 },
});

export const TEMPLATES: { key: string; description: string; strategy: Strategy }[] = [
  {
    key: 'golden-cross',
    description: 'Classic trend following: long when the 50-day SMA crosses above the 200-day.',
    strategy: {
      ...base(),
      name: 'Golden Cross',
      entry: { logic: 'all', rules: [{ left: ind('SMA', [50]), op: 'crossesAbove', right: ind('SMA', [200]) }] },
      exit: { logic: 'all', rules: [{ left: ind('SMA', [50]), op: 'crossesBelow', right: ind('SMA', [200]) }] },
    },
  },
  {
    key: 'rsi-reversion',
    description: 'Buy oversold dips in an uptrend (RSI(2) < 10 above the 200-day SMA), sell on the bounce.',
    strategy: {
      ...base(),
      name: 'RSI(2) Mean Reversion',
      entry: {
        logic: 'all',
        rules: [
          { left: ind('RSI', [2]), op: 'lt', right: num(10) },
          { left: price('close'), op: 'gt', right: ind('SMA', [200]) },
        ],
      },
      exit: { logic: 'any', rules: [{ left: ind('RSI', [2]), op: 'gt', right: num(70) }] },
      risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: null, maxBars: 10 },
    },
  },
  {
    key: 'macd-trend',
    description: 'MACD crosses its signal line while price is above the 200-day EMA.',
    strategy: {
      ...base(),
      name: 'MACD Trend',
      entry: {
        logic: 'all',
        rules: [
          { left: ind('MACD', [12, 26, 9], 'macd'), op: 'crossesAbove', right: ind('MACD', [12, 26, 9], 'signal') },
          { left: price('close'), op: 'gt', right: ind('EMA', [200]) },
        ],
      },
      exit: { logic: 'any', rules: [{ left: ind('MACD', [12, 26, 9], 'macd'), op: 'crossesBelow', right: ind('MACD', [12, 26, 9], 'signal') }] },
    },
  },
  {
    key: 'bollinger-dip',
    description: 'Buy closes below the lower Bollinger Band, exit at the middle band. 8% stop.',
    strategy: {
      ...base(),
      name: 'Bollinger Dip',
      entry: { logic: 'all', rules: [{ left: price('close'), op: 'crossesBelow', right: ind('BB', [20, 2], 'lower') }] },
      exit: { logic: 'any', rules: [{ left: price('close'), op: 'crossesAbove', right: ind('BB', [20, 2], 'middle') }] },
      risk: { stopLossPct: 8, takeProfitPct: null, trailingStopPct: null, maxBars: null },
    },
  },
  {
    key: 'donchian-turtle',
    description: 'Turtle-style breakout: buy a 55-day high, exit on a 20-day low.',
    strategy: {
      ...base(),
      name: 'Donchian Breakout',
      entry: { logic: 'all', rules: [{ left: price('close'), op: 'gt', right: ind('DC', [55], 'upper') }] },
      exit: { logic: 'any', rules: [{ left: price('close'), op: 'lt', right: ind('DC', [20], 'lower') }] },
    },
  },
  {
    key: 'supertrend',
    description: 'Ride the Supertrend: in while direction is up, out when it flips.',
    strategy: {
      ...base(),
      name: 'Supertrend Rider',
      entry: { logic: 'all', rules: [{ left: ind('ST', [10, 3], 'direction'), op: 'crossesAbove', right: num(0) }] },
      exit: { logic: 'any', rules: [{ left: ind('ST', [10, 3], 'direction'), op: 'crossesBelow', right: num(0) }] },
    },
  },
  {
    key: 'adx-ema',
    description: 'Fast EMA crosses slow EMA only when ADX shows a strong trend. 15% trailing stop.',
    strategy: {
      ...base(),
      name: 'Trending EMA Cross',
      entry: {
        logic: 'all',
        rules: [
          { left: ind('EMA', [20]), op: 'crossesAbove', right: ind('EMA', [50]) },
          { left: ind('ADX', [14], 'adx'), op: 'gt', right: num(20) },
        ],
      },
      exit: { logic: 'any', rules: [{ left: ind('EMA', [20]), op: 'crossesBelow', right: ind('EMA', [50]) }] },
      risk: { stopLossPct: null, takeProfitPct: null, trailingStopPct: 15, maxBars: null },
    },
  },
];

export const defaultStrategy = (): Strategy => structuredClone(TEMPLATES[0].strategy);
