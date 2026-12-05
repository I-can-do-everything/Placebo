/**
 * Cloudflare Pages Functions responses are not stored by the CDN on their own, so without this every
 * request would reach the upstream. The Cache API honours the Cache-Control set by the handler, and
 * answers marked no-store (timeouts) are never kept. Shared by the Pages Functions under functions/api.
 */
interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export async function withEdgeCache(request: Request, waitUntil: (p: Promise<unknown>) => void, handle: (r: Request) => Promise<Response>): Promise<Response> {
  const cache = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;
  if (!cache) return handle(request);
  const key = new Request(request.url, { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return hit;
  const response = await handle(request);
  if (!/no-store/.test(response.headers.get('cache-control') ?? '')) waitUntil(cache.put(key, response.clone()));
  return response;
}
