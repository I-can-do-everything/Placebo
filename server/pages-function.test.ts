import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/api/bars.js';

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare /api/bars edge cache', () => {
  it('stores cacheable answers and serves repeats without calling Yahoo again', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', {
      default: {
        match: async (r: Request) => store.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void store.set(r.url, res),
      },
    });
    const upstream = vi.fn(async () => new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', upstream);
    const pending: Promise<unknown>[] = [];
    const ctx = () => ({ request: new Request('https://x.test/api/bars?symbol=NOPE1'), waitUntil: (p: Promise<unknown>) => void pending.push(p) });
    expect((await onRequestGet(ctx())).status).toBe(404);
    await Promise.all(pending);
    expect((await onRequestGet(ctx())).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not store timeouts', async () => {
    const put = vi.fn();
    vi.stubGlobal('caches', { default: { match: async () => undefined, put } });
    vi.stubGlobal('fetch', async () => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    });
    const res = await onRequestGet({ request: new Request('https://x.test/api/bars?symbol=SPY'), waitUntil: () => {} });
    expect(res.status).toBe(504);
    expect(put).not.toHaveBeenCalled();
  });
});
