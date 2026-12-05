import type { BacktestResult, Trade } from './engine';
import { mean, sd, studentTSf } from './stats';

export interface Stats {
  totalReturn: number;
  cagr: number;
  volatility: number;
  sharpe: number;
  sortino: number;
  maxDrawdown: number;
  calmar: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  payoff: number;
  avgBars: number;
  exposure: number;
  bestTrade: number;
  worstTrade: number;
  maxConsecLosses: number;
  buyHoldReturn: number;
  buyHoldCagr: number;
  buyHoldMaxDrawdown: number;
  /** One-sided Student t-test that the mean trade return is above zero. */
  pValue: number;
  /**
   * One-sided Student t-test that trades beat holding the market for the same number of days:
   * each trade's return minus the window's average daily move compounded over its holding period
   * (with the trade's sign). In a rising market random entries make money on average, so pValue
   * alone fired on 14 to 17% of strategies with no timing skill; this version does not (VALIDATION.md).
   */
  excessPValue: number;
}

export function drawdownSeries(eq: number[]): number[] {
  let peak = -Infinity;
  return eq.map((v) => {
    peak = Math.max(peak, v);
    return Math.max(v / peak - 1, -1);
  });
}

/**
 * Trading days per year for annualizing: 252 for markets that close at weekends, 365 for ones
 * that trade every day, such as crypto. Annualizing a 7-day market with 252 understated its
 * volatility and Sharpe ratio by a factor of about 1.2.
 */
export function barsPerYearOf(days: number[], start = 0, end = days.length): number {
  const n = end - start;
  if (n < 30) return 252;
  const years = (days[end - 1] - days[start]) / 365.25;
  return years > 0 && (n - 1) / years > 300 ? 365 : 252;
}

export function computeStats(r: BacktestResult, days: number[], barsPerYear = barsPerYearOf(days, r.start, r.end)): Stats {
  const eq = r.equity;
  // After a total loss there is no capital left to earn a return on.
  const rets = eq.slice(1).map((v, i) => (eq[i] > 0 ? Math.max(v / eq[i] - 1, -1) : 0));
  const span = Math.max((days[r.end - 1] - days[r.start]) / 365.25, 1 / 365.25);
  const totalReturn = eq[eq.length - 1] / eq[0] - 1;
  const cagr = Math.pow(Math.max(1 + totalReturn, 1e-12), 1 / span) - 1;
  const vol = sd(rets) * Math.sqrt(barsPerYear);
  const downside = Math.sqrt(mean(rets.map((x) => Math.min(0, x) ** 2))) * Math.sqrt(barsPerYear);
  const maxDD = Math.min(0, ...drawdownSeries(eq));
  const bh = r.benchmark;
  const bhRet = bh[bh.length - 1] / bh[0] - 1;

  const tr = r.trades.map((t: Trade) => t.returnPct);
  const wins = r.trades.filter((t) => t.pnl > 0);
  const losses = r.trades.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);
  let consec = 0;
  let maxConsec = 0;
  for (const t of r.trades) {
    consec = t.pnl <= 0 ? consec + 1 : 0;
    maxConsec = Math.max(maxConsec, consec);
  }
  const avgWin = wins.length ? mean(wins.map((t) => t.returnPct)) : 0;
  const avgLoss = losses.length ? mean(losses.map((t) => t.returnPct)) : 0;
  const tStat = tr.length > 1 && sd(tr) > 0 ? mean(tr) / (sd(tr) / Math.sqrt(tr.length)) : 0;
  const dir = r.trades[0]?.side === 'short' ? -1 : 1;
  const perBar = bh.length > 1 ? Math.pow(bh[bh.length - 1] / bh[0], 1 / (bh.length - 1)) - 1 : 0;
  const ex = r.trades.map((t) => t.returnPct - dir * (Math.pow(1 + perBar, t.bars) - 1));
  const exT = ex.length > 1 && sd(ex) > 0 ? mean(ex) / (sd(ex) / Math.sqrt(ex.length)) : 0;

  return {
    totalReturn,
    cagr,
    volatility: vol,
    sharpe: vol > 0 ? (mean(rets) * barsPerYear) / vol : 0,
    sortino: downside > 0 ? (mean(rets) * barsPerYear) / downside : 0,
    maxDrawdown: maxDD,
    calmar: maxDD < 0 ? cagr / -maxDD : 0,
    trades: r.trades.length,
    winRate: r.trades.length ? wins.length / r.trades.length : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    avgWin,
    avgLoss,
    expectancy: tr.length ? mean(tr) : 0,
    payoff: avgLoss < 0 ? avgWin / -avgLoss : 0,
    avgBars: r.trades.length ? mean(r.trades.map((t) => t.bars)) : 0,
    exposure: r.position.length ? r.position.filter((p) => p !== 0).length / r.position.length : 0,
    bestTrade: tr.length ? Math.max(...tr) : 0,
    worstTrade: tr.length ? Math.min(...tr) : 0,
    maxConsecLosses: maxConsec,
    buyHoldReturn: bhRet,
    buyHoldCagr: Math.pow(1 + bhRet, 1 / span) - 1,
    buyHoldMaxDrawdown: Math.min(0, ...drawdownSeries(bh)),
    // Student's t with n - 1 degrees of freedom: the normal curve understates the tails when
    // there are few trades, which made small samples look more significant than they are.
    pValue: tr.length > 1 ? studentTSf(tStat, tr.length - 1) : 1,
    excessPValue: ex.length > 1 ? studentTSf(exT, ex.length - 1) : 1,
  };
}

export type ObjectiveKey = 'sharpe' | 'cagr' | 'totalReturn' | 'profitFactor' | 'calmar' | 'sortino';
export const OBJECTIVES: { key: ObjectiveKey; label: string }[] = [
  { key: 'sharpe', label: 'Sharpe ratio' },
  { key: 'sortino', label: 'Sortino ratio' },
  { key: 'calmar', label: 'Calmar (CAGR ÷ max DD)' },
  { key: 'cagr', label: 'CAGR' },
  { key: 'totalReturn', label: 'Total return' },
  { key: 'profitFactor', label: 'Profit factor' },
];
