/**
 * Plain-language descriptions of rules for the "in plain words" summary. The aim is a sentence
 * a newcomer can follow: indicators are spelled out, directions say buy or sell, and costs are
 * given as percentages rather than basis points.
 */
import { INDICATOR_MAP, isIndicatorId } from '../core/indicators';
import { COMPARATOR_LABEL, type Operand, type RuleGroup, type Strategy } from '../core/strategy';
import { unitOf } from '../core/timeframe';

const n = (x: number) => String(x);
/** The bar size the sentence is about. Set for the length of one call to strategyWords or longestLookback. */
let U = unitOf('1d');
const withUnit = <T>(interval: string | undefined, f: () => T): T => {
  const prev = U;
  U = unitOf(interval);
  try {
    return f();
  } finally {
    U = prev;
  }
};
const days = (x: number) => `${n(x)}-${U.adj}`;
const bars = (x: number) => `${n(x)} ${x === 1 ? U.one : U.many}`;
/** "daily", "hourly", "weekly", "15-minute" */
const per = () => U.label.toLowerCase();

type Ind = Extract<Operand, { type: 'indicator' }>;

const OUTPUT_WORDS: Record<string, string> = {
  upper: 'upper band',
  lower: 'lower band',
  middle: 'middle line',
  percentB: '%B (where the close sits between the bands)',
  width: 'band width',
  signal: 'signal line',
  hist: 'histogram',
  direction: 'direction (+1 up, -1 down)',
  plusDI: '+DI (upward pressure)',
  minusDI: '−DI (downward pressure)',
  k: '%K line',
  d: '%D line',
};

function indicatorWords(o: Ind): string {
  if (!isIndicatorId(o.id)) return o.id;
  const p = o.params;
  const out = OUTPUT_WORDS[o.output];
  switch (o.id) {
    case 'SMA':
      return `the ${days(p[0])} average price`;
    case 'EMA':
      return `the ${days(p[0])} exponential average price`;
    case 'WMA':
      return `the ${days(p[0])} weighted average price`;
    case 'VWAP':
      return `the ${days(p[0])} volume-weighted average price`;
    case 'VOLSMA':
      return `the ${days(p[0])} average volume`;
    case 'RSI':
      return `the ${days(p[0])} RSI (a 0 to 100 gauge of recent gains against losses)`;
    case 'BB':
      return `the ${out ?? o.output} of the ${days(p[0])} Bollinger Bands (${n(p[1])} standard deviations)`;
    case 'KC':
      return `the ${out ?? o.output} of the ${days(p[0])} Keltner Channel`;
    case 'DC':
      return o.output === 'upper'
        ? `the highest high of the previous ${bars(p[0])}`
        : o.output === 'lower'
          ? `the lowest low of the previous ${bars(p[0])}`
          : `the midpoint of the range over the previous ${bars(p[0])}`;
    case 'MACD':
      return o.output === 'macd' ? `the MACD line (${days(p[0])} minus ${days(p[1])} exponential average)` : `the MACD ${out ?? o.output}`;
    case 'ST':
      return o.output === 'direction' ? `the Supertrend direction (+1 up, -1 down)` : `the Supertrend line`;
    case 'ATR':
      return `the ${days(p[0])} average ${per()} range`;
    case 'ATRP':
      return `the ${days(p[0])} average ${per()} range as a percentage of price`;
    case 'ROC':
      return `the ${days(p[0])} percentage change`;
    case 'ZSCORE':
      return `how many standard deviations the close is from its ${days(p[0])} average`;
    case 'OBV':
      return 'on-balance volume';
    default: {
      const def = INDICATOR_MAP[o.id];
      const ps = p.length ? `(${p.join(', ')})` : '';
      return `${def.label}${ps}${def.outputs.length > 1 ? ` ${out ?? o.output}` : ''}`;
    }
  }
}

export function operandWords(o: Operand): string {
  if (o.type === 'number') return n(o.value);
  if (o.type === 'price') return o.field === 'volume' ? 'the volume' : `the ${o.field}`;
  return indicatorWords(o);
}

export function groupWords(g: RuleGroup): string | null {
  if (!g.rules.length) return null;
  return g.rules.map((c) => `${operandWords(c.left)} ${COMPARATOR_LABEL[c.op]} ${operandWords(c.right)}`).join(g.logic === 'all' ? ' and ' : ', or ');
}

/** Percent with up to two decimals and no trailing zeros: 1 bp is "0.01%". */
const bpsPct = (bps: number) => `${+(bps / 100).toFixed(4)}%`;

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);

/**
 * The whole strategy as two or three sentences. `market` is a ticker or an uploaded file's name;
 * `interval` the bar size, which sets the words for periods ("20-day", "20-week").
 */
export function strategyWords(s: Strategy, market: string, interval?: string): string {
  return withUnit(interval, () => strategySentences(s, market));
}

function strategySentences(s: Strategy, market: string): string {
  const entry = groupWords(s.entry);
  const exit = groupWords(s.exit);
  const act = s.side === 'long' ? `Buy ${market}` : `Sell ${market} short (a bet that it falls)`;
  const risk = [
    s.risk.stopLossPct != null && `a stop loss ${s.risk.stopLossPct}% from the entry price`,
    s.risk.takeProfitPct != null && `a profit target ${s.risk.takeProfitPct}% away`,
    s.risk.trailingStopPct != null && `a trailing stop ${s.risk.trailingStopPct}% behind the best price`,
    s.risk.maxBars != null && `a limit of ${bars(s.risk.maxBars)} per trade`,
  ].filter(Boolean) as string[];
  const parts = [
    entry ? `${act} at the next ${U.one}'s open when ${entry}.` : 'There are no entry rules yet, so nothing will trade.',
    exit ? `Close the position at the next open when ${exit}.` : entry ? 'There is no exit rule, so positions close only through the risk limits or at the end of the data.' : '',
    risk.length ? `Each trade also has ${list(risk)}.` : '',
    `Every trade puts ${s.sizePct}% of the account to work and pays a ${bpsPct(s.costs.commissionBps)} fee plus ${bpsPct(s.costs.slippageBps)} slippage on the way in and again on the way out.`,
  ];
  return parts.filter(Boolean).join(' ');
}

/**
 * The longest warm-up among the strategy's indicators, in bars: how much history the rules need
 * before they can give a signal at all. Only whole-number settings (periods) count.
 */
export function longestLookback(s: Strategy, interval?: string): { bars: number; words: string } | null {
  return withUnit(interval, () => lookback(s));
}

function lookback(s: Strategy): { bars: number; words: string } | null {
  let best: { bars: number; words: string } | null = null;
  for (const g of [s.entry, s.exit])
    for (const c of g.rules)
      for (const o of [c.left, c.right]) {
        if (o.type !== 'indicator' || !isIndicatorId(o.id)) continue;
        const def = INDICATOR_MAP[o.id];
        // MACD's slow and signal periods stack; everything else is bounded by its longest period.
        const periods = def.params.map((p, i) => (p.step >= 1 ? o.params[i] : 0));
        const need = o.id === 'MACD' ? o.params[1] + o.params[2] : Math.max(0, ...periods);
        if (need > (best?.bars ?? 0)) best = { bars: need, words: indicatorWords(o) };
      }
  return best;
}

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
/** A count spelt out for the start of a sentence, as the mockup does ("Forty-two settings"); digits from 100 up. */
export const spell = (n: number): string =>
  Number.isInteger(n) && n >= 0 && n < 100
    ? n <= 20
      ? WORDS[n]
      : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${WORDS[n % 10].toLowerCase()}` : ''}`
    : n.toLocaleString('en-GB');
