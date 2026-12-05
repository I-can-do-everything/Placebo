// Vercel Function: GET /api/quote?symbol=SPY
import { handleQuoteRequest } from '../server/quote.js';

export function GET(request: Request): Promise<Response> {
  // Optional: set FINNHUB_API_KEY in the project's environment variables for real-time US quotes.
  return handleQuoteRequest(request, { finnhubKey: process.env.FINNHUB_API_KEY || undefined });
}
