import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeSample } from './sample';
import stored from './sample.json';

describe('home page example', () => {
  it('matches what the engine computes from the bundled SPY prices', async () => {
    const bars = JSON.parse(readFileSync(new URL('../../public/data/SPY.json', import.meta.url), 'utf8'));
    // JSON round trip, so undefined fields and number formatting compare the way the file stores them.
    const fresh = JSON.parse(JSON.stringify(await computeSample(bars)));
    expect(fresh).toEqual(stored);
  }, 60_000);
});
