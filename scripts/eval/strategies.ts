/**
 * Strategies used to check the engine's trade accounting. They cover both sides, every exit
 * type (rule, stop, target, trailing stop, time limit, end of data), partial position sizes and
 * high costs, so every branch of the fill logic is exercised on real data.
 */
import { TEMPLATES, type Operand, type Strategy } from '../../src/core/strategy';

const ind = (id: string, params: number[], output = 'value'): Operand => ({ type: 'indicator', id, params, output });
const price = (field: 'open' | 'close' | 'high' | 'low' = 'close'): Operand => ({ type: 'price', field });
const t = (key: string) => structuredClone(TEMPLATES.find((x) => x.key === key)!.strategy);
const tweak = (s: Strategy, f: (s: Strategy) => void): Strategy => {
  const n = structuredClone(s);
  f(n);
  return n;
};

export const ENGINE_STRATEGIES: { id: string; strategy: Strategy }[] = [
  ...TEMPLATES.map((x) => ({ id: x.key, strategy: structuredClone(x.strategy) })),
  { id: 'golden-cross-short', strategy: tweak(t('golden-cross'), (s) => (s.side = 'short')) },
  { id: 'rsi-stop-target', strategy: tweak(t('rsi-reversion'), (s) => (s.risk = { stopLossPct: 3, takeProfitPct: 4, trailingStopPct: null, maxBars: 10 })) },
  {
    id: 'bollinger-trail-half',
    strategy: tweak(t('bollinger-dip'), (s) => {
      s.risk.trailingStopPct = 5;
      s.sizePct = 50;
      s.costs = { commissionBps: 10, slippageBps: 10 };
    }),
  },
  { id: 'donchian-short-risk', strategy: tweak(t('donchian-turtle'), (s) => ((s.side = 'short'), (s.risk = { stopLossPct: 5, takeProfitPct: 10, trailingStopPct: null, maxBars: 15 }))) },
  {
    id: 'candle-churn',
    strategy: tweak(t('golden-cross'), (s) => {
      s.entry = { logic: 'all', rules: [{ left: price('close'), op: 'gt', right: price('open') }] };
      s.exit = { logic: 'any', rules: [{ left: price('close'), op: 'lt', right: price('open') }] };
      s.risk = { stopLossPct: 2, takeProfitPct: 2, trailingStopPct: 3, maxBars: 5 };
      s.costs = { commissionBps: 5, slippageBps: 5 };
    }),
  },
  {
    id: 'supertrend-short-tp',
    strategy: tweak(t('supertrend'), (s) => {
      s.side = 'short';
      s.entry = { logic: 'all', rules: [{ left: ind('ST', [10, 3], 'direction'), op: 'crossesBelow', right: { type: 'number', value: 0 } }] };
      s.exit = { logic: 'any', rules: [{ left: ind('ST', [10, 3], 'direction'), op: 'crossesAbove', right: { type: 'number', value: 0 } }] };
      s.risk = { stopLossPct: null, takeProfitPct: 6, trailingStopPct: 4, maxBars: null };
      s.sizePct = 80;
    }),
  },
];
