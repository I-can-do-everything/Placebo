// Cloudflare Pages Function: GET /api/bars?symbol=SPY
import { handleBarsRequest } from '../../server/yahoo';

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

/**
 * Pages Functions responses are not stored by the CDN on their own, so without this every
 * request would reach Yahoo. The Cache API honours the Cache-Control set by the handler:
 * tickers for 12 hours, unknown symbols and redirects for their shorter lifetimes, and
 * timeouts (no-store) not at all.
 */
export const onRequestGet = async ({ request, waitUntil }: { request: Request; waitUntil: (p: Promise<unknown>) => void }) => {
  const cache = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return handleBarsRequest(request);
  const key = new Request(request.url, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await handleBarsRequest(request);
  if (!/no-store/.test(response.headers.get('cache-control') ?? '')) waitUntil(cache.put(key, response.clone()));
  return response;
};
