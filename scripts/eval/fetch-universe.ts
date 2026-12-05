/**
 * Downloads daily bars for the evaluation universe into .cache/eval/bars (gitignored).
 * Source: Yahoo Finance chart API, the same endpoint and adjustment the app's serverless
 * function uses. Existing files younger than a week are kept, so re-running is cheap.
 *
 *   npx tsx scripts/eval/fetch-universe.ts [--force]
 */
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchYahooBars } from '../../server/yahoo';
import { CACHE, ensureDir, log } from './common';
import { FROM_DAY, UNIVERSE } from './universe';

const dir = ensureDir(join(CACHE, 'bars'));
const force = process.argv.includes('--force');
let ok = 0;
const failed: string[] = [];
for (const u of UNIVERSE) {
  const f = join(dir, `${u.s}.json`);
  if (!force && existsSync(f) && Date.now() - statSync(f).mtimeMs < 7 * 86400000) {
    ok++;
    continue;
  }
  try {
    const b = await fetchYahooBars(u.s, FROM_DAY);
    writeFileSync(f, JSON.stringify({ ...b, symbol: u.s }));
    log(`fetched ${u.s.padEnd(8)} ${b.d.length} bars`);
    ok++;
  } catch (e) {
    failed.push(u.s);
    log(`failed  ${u.s}: ${(e as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, 200));
}
log(`${ok} of ${UNIVERSE.length} tickers cached in ${dir}${failed.length ? `; missing ${failed.join(', ')}` : ''}.`);
if (ok < 50) process.exitCode = 1;
