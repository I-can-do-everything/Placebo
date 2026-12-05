// Vercel Function: GET /api/bars?symbol=SPY
import { handleBarsRequest } from '../server/yahoo.js';

export function GET(request: Request): Promise<Response> {
  return handleBarsRequest(request);
}
