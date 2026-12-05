/**
 * Strict reader for strategies that arrive from outside the app: share links and
 * "Open JSON" files. Anything that reaches the rule builder, the chart or the engine
 * goes through here first, so a crafted or outdated payload can never crash a render
 * or hand the indicator loops a nonsensical window.
 *
 * Structure problems (unknown indicator, missing rule parts, wrong types) reject the
 * whole strategy. Out-of-range numbers are clamped to the same limits the UI allows and
 * reported as `adjusted`, so the caller can say so.
 */
import { INDICATOR_MAP, isIndicatorId } from '../core/indicators';
import { COMPARATOR_LABEL, type Comparator, type Condition, type Operand, type PriceField, type RuleGroup, type Strategy } from '../core/strategy';

export const LIMITS = {
  rulesPerGroup: 20,
  nameLength: 200,
  sizePct: [1, 100],
  /** Basis points per side. 1,000 bps is 10%, far beyond any real cost. */
  costBps: [0, 1000],
  stopPct: [0.1, 100],
  takeProfitPct: [0.1, 10_000],
  maxBars: [1, 10_000],
  /** Comparison thresholds such as "RSI is below 10". */
  number: [-1e9, 1e9],
} as const;

const PRICE_FIELDS: readonly PriceField[] = ['open', 'high', 'low', 'close', 'volume'];

export type StrategyCheck = { ok: true; strategy: Strategy; adjusted: string[] } | { ok: false; reason: string };

class Invalid extends Error {}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Clamp `v` into [lo, hi]; record a note when it had to move. */
function clampNote(v: number, [lo, hi]: readonly [number, number], what: string, notes: string[]): number {
  if (v < lo || v > hi) {
    const c = Math.min(hi, Math.max(lo, v));
    notes.push(`${what} was ${v}, now ${c}`);
    return c;
  }
  return v;
}

function readOperand(x: unknown, where: string, notes: string[]): Operand {
  if (!isObj(x)) throw new Invalid(`${where} is missing`);
  if (x.type === 'price') {
    if (!PRICE_FIELDS.includes(x.field as PriceField)) throw new Invalid(`${where} uses an unknown price field`);
    return { type: 'price', field: x.field as PriceField };
  }
  if (x.type === 'number') {
    if (!isNum(x.value)) throw new Invalid(`${where} is not a number`);
    return { type: 'number', value: clampNote(x.value, LIMITS.number, where, notes) };
  }
  if (x.type === 'indicator') {
    if (!isIndicatorId(x.id)) throw new Invalid(`${where} uses an indicator this version does not know (${String(x.id).slice(0, 24)})`);
    const def = INDICATOR_MAP[x.id];
    if (!Array.isArray(x.params) || x.params.length !== def.params.length || !x.params.every(isNum))
      throw new Invalid(`${where} has the wrong settings for ${def.label}`);
    const raw = x.params as number[];
    const params = def.params.map((p, i) => clampNote(raw[i], [p.min, p.max], `${def.label} ${p.label.toLowerCase()}`, notes));
    if (typeof x.output !== 'string' || !def.outputs.includes(x.output)) throw new Invalid(`${where} asks ${def.label} for an output it does not have`);
    return { type: 'indicator', id: def.id, params, output: x.output };
  }
  throw new Invalid(`${where} has an unknown kind`);
}

function readGroup(x: unknown, title: string, notes: string[]): RuleGroup {
  if (!isObj(x)) throw new Invalid(`the ${title} rules are missing`);
  if (x.logic !== 'all' && x.logic !== 'any') throw new Invalid(`the ${title} rules must use "all" or "any"`);
  if (!Array.isArray(x.rules)) throw new Invalid(`the ${title} rules are missing`);
  if (x.rules.length > LIMITS.rulesPerGroup) throw new Invalid(`there are more than ${LIMITS.rulesPerGroup} ${title} conditions`);
  const rules: Condition[] = x.rules.map((r, i) => {
    const where = `${title} condition ${i + 1}`;
    if (!isObj(r)) throw new Invalid(`${where} is empty`);
    if (typeof r.op !== 'string' || !Object.hasOwn(COMPARATOR_LABEL, r.op)) throw new Invalid(`${where} has an unknown comparison`);
    return { left: readOperand(r.left, `${where}, left side`, notes), op: r.op as Comparator, right: readOperand(r.right, `${where}, right side`, notes) };
  });
  return { logic: x.logic, rules };
}

function readRisk(x: unknown, notes: string[]): Strategy['risk'] {
  const r = isObj(x) ? x : {};
  const one = (k: keyof Strategy['risk'], range: readonly [number, number], what: string, integer = false): number | null => {
    const v = r[k];
    if (v == null) return null;
    if (!isNum(v)) throw new Invalid(`the ${what} is not a number`);
    return clampNote(integer ? Math.round(v) : v, range, what, notes);
  };
  return {
    stopLossPct: one('stopLossPct', LIMITS.stopPct, 'stop loss'),
    takeProfitPct: one('takeProfitPct', LIMITS.takeProfitPct, 'profit target'),
    trailingStopPct: one('trailingStopPct', LIMITS.stopPct, 'trailing stop'),
    maxBars: one('maxBars', LIMITS.maxBars, 'holding limit', true),
  };
}

/** Validate and normalise an untrusted strategy. Never throws. */
export function checkStrategy(x: unknown): StrategyCheck {
  const notes: string[] = [];
  try {
    if (!isObj(x)) throw new Invalid('it is not a strategy object');
    if (typeof x.name !== 'string') throw new Invalid('the strategy has no name');
    if (x.side !== 'long' && x.side !== 'short') throw new Invalid('the direction must be long or short');
    if (!isNum(x.sizePct)) throw new Invalid('the position size is not a number');
    const costs = isObj(x.costs) ? x.costs : null;
    if (!costs || !isNum(costs.commissionBps) || !isNum(costs.slippageBps)) throw new Invalid('the trading costs are missing');
    const name = x.name.length > LIMITS.nameLength ? x.name.slice(0, LIMITS.nameLength) : x.name;
    if (name !== x.name) notes.push('the name was shortened');
    const strategy: Strategy = {
      name,
      side: x.side,
      entry: readGroup(x.entry, 'entry', notes),
      exit: readGroup(x.exit, 'exit', notes),
      risk: readRisk(x.risk, notes),
      sizePct: clampNote(x.sizePct, LIMITS.sizePct, 'position size', notes),
      costs: {
        commissionBps: clampNote(costs.commissionBps, LIMITS.costBps, 'commission', notes),
        slippageBps: clampNote(costs.slippageBps, LIMITS.costBps, 'slippage', notes),
      },
    };
    return { ok: true, strategy, adjusted: notes };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, reason: e.message };
    return { ok: false, reason: 'it could not be read' };
  }
}
