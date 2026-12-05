import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vercel compiles each function file on its own and runs it as an ES module, where a relative
// import must name the file it loads ('./yahoo.js', not './yahoo'). Without the extension every
// function fails at start-up with FUNCTION_INVOCATION_FAILED, even though tests and the dev server
// pass, so this checks the source directly.
const DIRS = ['api', 'functions/api', 'server'];

describe('serverless function imports', () => {
  it('give every relative import a .js extension', () => {
    const bad: string[] = [];
    for (const dir of DIRS) {
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
        const src = readFileSync(join(dir, f), 'utf8');
        for (const m of src.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
          if (!m[1].endsWith('.js')) bad.push(`${dir}/${f}: ${m[1]}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
