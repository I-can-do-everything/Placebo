/**
 * npm run eval: the whole validation harness, in order.
 *
 *   1. fetch-universe  daily bars for 70 tickers into .cache/eval (skipped when fresh)
 *   2. export-js       the app's indicators, signals, trades and statistics
 *   3. reference.py    the independent Python check (needs Python with scripts/eval/requirements.txt;
 *                      set PYTHON to its interpreter, otherwise python3 is tried and the step is
 *                      skipped with a message if TA-Lib is missing)
 *   4. calibration     placebo test and t-test on no-edge and planted-edge strategies
 *   5. overfitting     bootstrap coverage, deflated Sharpe, PBO and walk-forward
 *   6. breadth         the combined placebo test across baskets of markets
 *   7. timeframes      weekly, monthly and hourly bars against Yahoo Finance's own (needs the network)
 *   8. live            the live monitor against the engine, and provisional signals against the close
 *   9. summary         the figures the app quotes
 *  10. report          VALIDATION.md, written from the result files
 *
 * Pass --quick for a smoke run on a few tickers (its results are not for reporting), or --dev to
 * run steps 4 and 5 on the development tickers.
 */
import { spawnSync } from 'node:child_process';
import { ROOT } from './common';

const args = process.argv.slice(2);
const step = (cmd: string, a: string[], optional = false) => {
  console.log(`\n> ${cmd} ${a.join(' ')}`);
  const r = spawnSync(cmd, a, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    if (optional) {
      console.log(`(skipped: ${cmd} exited with ${r.status ?? r.error?.message})`);
      return false;
    }
    process.exit(r.status ?? 1);
  }
  return true;
};
const tsx = (f: string, extra: string[] = []) => step('npx', ['tsx', `scripts/eval/${f}`, ...extra]);

tsx('fetch-universe.ts');
tsx('export-js.ts', args.filter((a) => a === '--quick'));
const py = process.env.PYTHON ?? 'python3';
const hasTalib = spawnSync(py, ['-c', 'import talib, pandas, scipy'], { cwd: ROOT }).status === 0;
if (hasTalib) step(py, ['scripts/eval/reference.py', ...args.filter((a) => a === '--quick')]);
else console.log(`\nSkipping the Python reference check: ${py} cannot import talib, pandas and scipy. See scripts/eval/requirements.txt.`);
tsx('calibration.ts', args);
tsx('overfitting.ts', args);
tsx('breadth.ts', args);
if (!args.includes('--dev')) tsx('timeframes.ts', args.filter((a) => a === '--quick'));
if (!args.includes('--dev')) tsx('live.ts', args.filter((a) => a === '--quick'));
if (!args.includes('--quick') && !args.includes('--dev')) {
  tsx('summary.ts');
  tsx('report.ts');
}
