/**
 * Writes src/landing/sample.json: every number and small figure on the home page, computed from
 * the bundled SPY prices by the app's own engine. Run after refreshing the price snapshot
 * (`npm run data` does both); a test fails if the file falls out of step with the engine.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { computeSample } from '../src/landing/sample';

const bars = JSON.parse(readFileSync(new URL('../public/data/SPY.json', import.meta.url), 'utf8'));
const sample = await computeSample(bars);
writeFileSync(new URL('../src/landing/sample.json', import.meta.url), JSON.stringify(sample) + '\n');
const { placebo, stats, opt } = sample;
console.log(
  `SPY ${sample.first} to ${sample.last}: beat ${placebo.beat} of 500, p = ${placebo.pValue}, ${stats.trades} trades, rule ${stats.totalReturn} against ${stats.buyHoldReturn}; best ${opt.best.x}/${opt.best.y}, Sharpe ${opt.ins.sharpe} fitted, ${opt.oos?.sharpe} unseen.`,
);
