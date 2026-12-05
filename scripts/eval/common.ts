import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Bars } from '../../src/core/engine';

export const ROOT = join(import.meta.dirname, '..', '..');
/** Raw downloads and large intermediate files. Gitignored. */
export const CACHE = join(ROOT, '.cache', 'eval');
/** Compact results that are committed and shown on the validation page. */
export const RESULTS = join(ROOT, 'src', 'validation', 'results');

export function ensureDir(d: string) {
  mkdirSync(d, { recursive: true });
  return d;
}

export interface CachedBars extends Bars {
  symbol: string;
}

export function loadCached(symbol: string): CachedBars | null {
  const f = join(CACHE, 'bars', `${symbol}.json`);
  if (!existsSync(f)) return null;
  return JSON.parse(readFileSync(f, 'utf8')) as CachedBars;
}

export function writeResult(name: string, data: unknown) {
  ensureDir(RESULTS);
  writeFileSync(join(RESULTS, `${name}.json`), JSON.stringify(data, (_, v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(6) : v), 1) + '\n');
}

/** Small, fast, seedable generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const quick = process.argv.includes('--quick');
export const log = (...a: unknown[]) => console.log(...a);
