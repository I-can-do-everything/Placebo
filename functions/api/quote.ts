// Cloudflare Pages Function: GET /api/quote?symbol=SPY
import { handleQuoteRequest } from '../../server/quote.js';
import { withEdgeCache } from '../../server/edge-cache.js';

/**
 * Same handler as on Vercel. Pages passes variables and secrets in `env`, not process.env: add
 * FINNHUB_API_KEY as an encrypted variable in the project's settings to turn on real-time US quotes.
 */
export const onRequestGet = ({ request, env, waitUntil }: { request: Request; env?: { FINNHUB_API_KEY?: string }; waitUntil: (p: Promise<unknown>) => void }) =>
  withEdgeCache(request, waitUntil, (r) => handleQuoteRequest(r, { finnhubKey: env?.FINNHUB_API_KEY || undefined }));
