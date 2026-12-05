// Cloudflare Pages Function: GET /api/bars?symbol=SPY
import { handleBarsRequest } from '../../server/yahoo.js';
import { withEdgeCache } from '../../server/edge-cache.js';

/**
 * Pages Functions responses are not stored by the CDN on their own, so without the Cache API every
 * request would reach Yahoo. It honours the Cache-Control set by the handler: tickers for 12 hours,
 * unknown symbols and redirects for their shorter lifetimes, and timeouts (no-store) not at all.
 */
export const onRequestGet = ({ request, waitUntil }: { request: Request; waitUntil: (p: Promise<unknown>) => void }) => withEdgeCache(request, waitUntil, handleBarsRequest);
