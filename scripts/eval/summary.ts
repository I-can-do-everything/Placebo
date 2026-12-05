/**
 * Condenses the result files into src/validation/results/summary.json, the handful of measured
 * figures the app quotes next to its statistics (for example the placebo test's false-alarm rate).
 * The app never states a reliability figure that is not in this file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, writeResult } from './common';

const read = (name: string) => JSON.parse(readFileSync(join(RESULTS, `${name}.json`), 'utf8'));
const cal = read('calibration');
const of = read('overfitting');
const cor = read('correctness');

type Rate = { rate: number; n: number };
const pooled = (rows: { [k: string]: Rate }[]) => {
  const n = rows.reduce((s, r) => s + Object.values(r)[0].n, 0);
  const hits = rows.reduce((s, r) => s + Object.values(r)[0].rate * Object.values(r)[0].n, 0);
  return { rate: hits / n, n };
};
const nulls = ['coin-real', 'rules-shuffled'].map((k) => cal.byScenario[k]);
const pick = (m: string) => pooled(nulls.map((s) => ({ x: s[m].at05 })));
const boot = of.bootstrap.rows.filter((r: { blockLength: number; days: number }) => r.blockLength === 20 && r.days === 2520);
const steady = cor.indicatorsSteady.filter((r: { series: string }) => !r.series.includes('-talib'));

writeResult('summary', {
  generated: new Date().toISOString().slice(0, 10),
  tickers: cal.tickers.length,
  placebo: {
    falseAlarms: pick('shipped'),
    candidateFalseAlarms: pick('exitsDrift'),
    powerAtEdge30: cal.byScenario['edge-0.3'].shipped.at05.rate,
    powerAtEdge20: cal.byScenario['edge-0.2'].shipped.at05.rate,
    /** Strategies whose trades can leave at a take profit, where the test runs a little liberal. */
    targetFalseAlarms: { rate: cal.byRisk.target.shipped.at05.rate, n: cal.byRisk.target.judged },
  },
  tTest: { raw: pooled(nulls.map((s) => ({ x: s.tTest.at05 }))), excess: pooled(nulls.map((s) => ({ x: s.tTestExcess.at05 }))) },
  bootstrap: {
    blockLength: 20,
    sharpeCoverage: Math.min(...boot.map((r: { sharpe: number }) => r.sharpe)),
    cagrCoverage: Math.min(...boot.map((r: { cagr: number }) => r.cagr)),
    drawdownCoverage: Math.min(...boot.map((r: { maxDrawdown: number }) => r.maxDrawdown)),
  },
  deflated: { naive: of.nullSearch.naivePsrAbove95, deflated: of.nullSearch.dsrAbove95, searches: of.nullSearch.n },
  walkForward: of.realSearch.predictHoldoutSharpe,
  pbo: of.realSearch.pbo,
  correctness: {
    series: steady.length,
    maxRelSteady: Math.max(...steady.map((r: { maxRel: number }) => r.maxRel)),
    trades: cor.engine.tradesCompared,
    engineMismatches: cor.engine.tradeCountMismatches + cor.engine.indexMismatches + cor.engine.reasonMismatches,
  },
});
console.log('wrote summary.json');
